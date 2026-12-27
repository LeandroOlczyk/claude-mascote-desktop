//! Os passos da tarefa: o que o Claude mudou na lista dele, para o mascote mostrar quanto falta.
//! Só os estados saem daqui; o texto dos passos não é guardado, enviado ao frontend nem registrado.

use serde::{Deserialize, Serialize};

/// A lista de passos do aplicativo do Claude.
const APP_PLAN: &str = "mcp__ccd_turn__update_plan";
/// Passos de uma lista que o mascote conta; os outros são ignorados.
const MAX_STEPS: usize = 99;
const MAX_ID: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    Pending,
    InProgress,
    Completed,
    /// Só na atualização de um passo.
    Deleted,
}

/// O que uma ferramenta de lista muda.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StepChange {
    /// A lista inteira, no lugar da anterior.
    List {
        steps: Vec<StepStatus>,
    },
    /// Conclui o passo atual e começa o próximo.
    Advance,
    /// Conclui e começa passos pela posição, contada a partir de 1.
    Mark {
        done: Vec<usize>,
        start: Option<usize>,
    },
    /// Mais um passo, por começar.
    Add,
    Set {
        id: String,
        status: StepStatus,
    },
}

#[derive(Deserialize)]
struct Payload<T> {
    tool_input: T,
}

#[derive(Deserialize)]
struct Step {
    status: StepStatus,
}

#[derive(Deserialize)]
struct Plan {
    items: Option<Vec<Step>>,
    #[serde(default)]
    advance: bool,
    #[serde(default)]
    done: Vec<usize>,
    start: Option<usize>,
}

#[derive(Deserialize)]
struct Todos {
    todos: Vec<Step>,
}

#[derive(Deserialize)]
struct TaskUpdate {
    #[serde(rename = "taskId", alias = "task_id", alias = "id")]
    task_id: String,
    status: Option<StepStatus>,
}

/// O que a chamada de `tool` (o corpo do hook) muda na lista. `None`: não é uma ferramenta de lista,
/// não muda nenhum passo ou veio num formato desconhecido.
pub fn change(tool: &str, body: &[u8]) -> Option<StepChange> {
    match tool {
        APP_PLAN => plan_change(input(body)?),
        "TodoWrite" => Some(list(input::<Todos>(body)?.todos)),
        "TaskCreate" => Some(StepChange::Add),
        "TaskUpdate" => {
            let TaskUpdate { task_id, status } = input(body)?;
            let is_id = (1..=MAX_ID).contains(&task_id.len());
            Some(StepChange::Set {
                id: is_id.then_some(task_id)?,
                status: status?,
            })
        }
        _ => None,
    }
}

fn input<T: for<'de> Deserialize<'de>>(body: &[u8]) -> Option<T> {
    let payload: Payload<T> = serde_json::from_slice(body).ok()?;
    Some(payload.tool_input)
}

fn plan_change(plan: Plan) -> Option<StepChange> {
    let Plan {
        items,
        advance,
        done,
        start,
    } = plan;
    if let Some(items) = items {
        return Some(list(items));
    }
    let is_step = |position: &usize| (1..=MAX_STEPS).contains(position);
    let done: Vec<usize> = done.into_iter().filter(is_step).take(MAX_STEPS).collect();
    let start = start.filter(is_step);
    if !done.is_empty() || start.is_some() {
        return Some(StepChange::Mark { done, start });
    }
    advance.then_some(StepChange::Advance)
}

fn list(steps: Vec<Step>) -> StepChange {
    let steps = steps.into_iter().map(|step| step.status);
    StepChange::List {
        steps: steps.take(MAX_STEPS).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn change_of(tool: &str, input: Value) -> Option<StepChange> {
        change(
            tool,
            json!({ "tool_name": tool, "tool_input": input })
                .to_string()
                .as_bytes(),
        )
    }

    #[test]
    fn a_lista_do_aplicativo() {
        use StepStatus::{Completed, InProgress, Pending};
        let items = json!({ "intro": "Vou fazer", "scope": "continuation", "items": [
            { "content": "Ler", "status": "completed" },
            { "content": "Mudar", "status": "in_progress", "session": "x" },
            { "content": "Testar", "status": "pending" },
        ] });
        let steps = vec![Completed, InProgress, Pending];
        assert_eq!(change_of(APP_PLAN, items), Some(StepChange::List { steps }));
        assert_eq!(
            change_of(APP_PLAN, json!({ "advance": true })),
            Some(StepChange::Advance)
        );
        assert_eq!(
            change_of(APP_PLAN, json!({ "done": [2, 3], "start": 5 })),
            Some(StepChange::Mark {
                done: vec![2, 3],
                start: Some(5)
            })
        );
        assert_eq!(
            change_of(APP_PLAN, json!({ "start": 4 })),
            Some(StepChange::Mark {
                done: vec![],
                start: Some(4)
            })
        );
    }

    #[test]
    fn as_listas_do_terminal() {
        let todos =
            json!({ "todos": [{ "content": "a", "activeForm": "b", "status": "pending" }] });
        assert_eq!(
            change_of("TodoWrite", todos),
            Some(StepChange::List {
                steps: vec![StepStatus::Pending]
            })
        );
        assert_eq!(
            change_of("TaskCreate", json!({ "subject": "a" })),
            Some(StepChange::Add)
        );
        for key in ["taskId", "task_id", "id"] {
            assert_eq!(
                change_of("TaskUpdate", json!({ key: "7", "status": "deleted" })),
                Some(StepChange::Set {
                    id: "7".into(),
                    status: StepStatus::Deleted
                }),
                "{key}"
            );
        }
    }

    #[test]
    fn o_que_nao_muda_passo_nenhum_ou_nao_se_entende_vale_nada() {
        for (tool, input) in [
            ("Bash", json!({ "command": "ls", "advance": true })),
            ("mcp__outro__update_plan", json!({ "advance": true })),
            (APP_PLAN, json!({})),
            (APP_PLAN, json!({ "advance": false })),
            (APP_PLAN, json!({ "advance": "sim" })),
            (APP_PLAN, json!({ "items": "a, b" })),
            (APP_PLAN, json!({ "items": [{ "status": "quase" }] })),
            (APP_PLAN, json!({ "done": [-1] })),
            (APP_PLAN, json!({ "done": [0, 100], "start": 0 })),
            (APP_PLAN, json!(null)),
            ("TodoWrite", json!({})),
            ("TaskUpdate", json!({ "taskId": "1", "subject": "b" })),
            ("TaskUpdate", json!({ "taskId": "", "status": "completed" })),
            (
                "TaskUpdate",
                json!({ "taskId": "x".repeat(65), "status": "completed" }),
            ),
            ("TaskUpdate", json!({ "status": "completed" })),
            ("TaskList", json!({})),
        ] {
            assert_eq!(change_of(tool, input.clone()), None, "{tool} {input}");
        }
        assert_eq!(change(APP_PLAN, b"{nope"), None);
    }

    #[test]
    fn lista_enorme_e_cortada() {
        let todos = vec![json!({ "status": "pending" }); 500];
        let Some(StepChange::List { steps }) = change_of("TodoWrite", json!({ "todos": todos }))
        else {
            panic!("esperava uma lista");
        };
        assert_eq!(steps.len(), MAX_STEPS);
        let mut done = vec![0, 100, 7];
        done.resize(500, 3);
        let Some(StepChange::Mark { done, start: None }) =
            change_of(APP_PLAN, json!({ "done": done, "start": 100 }))
        else {
            panic!("esperava passos concluídos");
        };
        assert_eq!((done.len(), done[0], done[1]), (MAX_STEPS, 7, 3));
    }

    #[test]
    fn o_texto_dos_passos_nao_vai_ao_frontend() {
        let todos = json!({ "todos": [{ "content": "segredo", "status": "in_progress" }] });
        let sent = serde_json::to_value(change_of("TodoWrite", todos)).unwrap();
        assert_eq!(sent, json!({ "kind": "list", "steps": ["in_progress"] }));
        let sent = serde_json::to_value(StepChange::Mark {
            done: vec![1],
            start: None,
        });
        assert_eq!(
            sent.unwrap(),
            json!({ "kind": "mark", "done": [1], "start": null })
        );
    }
}
