//! Quantos tokens o Claude gastou numa tarefa e o tamanho da conversa. A conta vem do arquivo em que o
//! Claude Code grava a conversa (`transcript_path` dos hooks): cada resposta traz o próprio uso.
//!
//! Só números saem daqui: nem o texto da conversa, nem o caminho do arquivo, vão para o frontend ou para
//! o log. O caminho vem de fora, então só vale um `.jsonl` dentro da pasta `projects` do Claude Code: isso
//! é conferido no texto antes de tocar no disco (um caminho de rede não pode nem ser aberto) e de novo
//! depois de resolver os links. O arquivo passa de dezenas de MB: a leitura vem do fim para o começo, para
//! onde a tarefa começou e tem limite de bytes.

use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;

/// De quantas conversas o app guarda o caminho.
const MAX_CONVERSATIONS: usize = 256;
/// Quanto ler, no total, para somar uma tarefa. Passou disso, fica sem a conta.
const MAX_TASK_BYTES: u64 = 64 * 1024 * 1024;
/// Quanto ler para achar a última resposta.
const MAX_SIZE_BYTES: u64 = 8 * 1024 * 1024;
/// Quanto ler por vez.
const CHUNK_BYTES: usize = 256 * 1024;
/// Quantos arquivos de ajudantes somar numa tarefa.
const MAX_HELPERS: usize = 256;

/// O modelo que o Claude Code põe nas mensagens que ele mesmo escreve, sem uso.
const NO_MODEL: &str = "<synthetic>";

/// Onde está gravada cada conversa.
pub struct Transcripts {
    /// A pasta `projects` do Claude Code; `None` se não dá para saber onde ela fica.
    root: Option<PathBuf>,
    /// Sessão e arquivo, da usada há mais tempo para a mais recente.
    known: Mutex<VecDeque<(String, PathBuf)>>,
}

impl Transcripts {
    pub fn new(root: Option<PathBuf>) -> Self {
        Self {
            root: root.filter(|root| root.is_absolute()),
            known: Mutex::default(),
        }
    }

    /// Guarda o arquivo de uma conversa, se ele estiver onde o Claude Code os grava. Não toca no disco.
    pub fn remember(&self, session: &str, path: &str) {
        let path = PathBuf::from(path);
        if !self
            .root
            .as_deref()
            .is_some_and(|root| is_transcript_of(root, &path))
        {
            return;
        }
        let mut known = self.lock();
        known.retain(|(id, _)| id != session);
        known.push_back((session.to_owned(), path));
        if known.len() > MAX_CONVERSATIONS {
            known.pop_front();
        }
    }

    /// Tokens novos (entrada nova, cache gravado e saída) desde `since`, com os dos ajudantes. O que o
    /// Claude releu da conversa fica de fora. `None`: não deu para contar.
    pub fn task_tokens(&self, session: &str, since: SystemTime) -> Option<u64> {
        let main = self.find(session)?;
        let since_ms = since.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
        let mut tally = Tally::new(since_ms, MAX_TASK_BYTES);
        tally.add(self.open(&main)?).ok()?;
        for helper in helpers_of(&main, since) {
            tally.add(self.open(&helper)?).ok()?;
        }
        (tally.tokens > 0).then_some(tally.tokens)
    }

    /// O tamanho da conversa: o que o Claude leu e escreveu na última resposta. `None` se não achou, ou se
    /// a memória foi compactada depois dela (o tamanho novo só se sabe na próxima).
    pub fn conversation_tokens(&self, session: &str) -> Option<u64> {
        last_size(self.open(&self.find(session)?)?, MAX_SIZE_BYTES).ok()?
    }

    fn find(&self, session: &str) -> Option<PathBuf> {
        let known = self.lock();
        let (_, path) = known.iter().find(|(id, _)| id == session)?;
        Some(path.clone())
    }

    /// Abre o arquivo se, resolvidos os links, ele continua dentro da pasta do Claude Code.
    fn open(&self, path: &Path) -> Option<File> {
        let root = fs::canonicalize(self.root.as_deref()?).ok()?;
        let real = fs::canonicalize(path).ok()?;
        if !real.starts_with(root) {
            return None;
        }
        let file = File::open(real).ok()?;
        file.metadata().ok()?.is_file().then_some(file)
    }

    fn lock(&self) -> MutexGuard<'_, VecDeque<(String, PathBuf)>> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// O caminho é, no texto, o de um `.jsonl` dentro de `root`? O Windows não diferencia maiúsculas.
fn is_transcript_of(root: &Path, path: &Path) -> bool {
    let goes_up = path.components().any(|part| part == Component::ParentDir);
    is_jsonl(path) && !goes_up && {
        let mut parts = path.components();
        root.components().all(|expected| {
            parts
                .next()
                .is_some_and(|part| part.as_os_str().eq_ignore_ascii_case(expected.as_os_str()))
        })
    }
}

fn is_jsonl(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("jsonl"))
}

/// Os arquivos dos ajudantes da conversa (`<sessão>/subagents/*.jsonl`) que mudaram desde `since`.
fn helpers_of(main: &Path, since: SystemTime) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(main.with_extension("").join("subagents")) else {
        return Vec::new();
    };
    let changed = |path: &PathBuf| {
        fs::metadata(path)
            .and_then(|meta| meta.modified())
            .is_ok_and(|modified| modified >= since)
    };
    entries
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| is_jsonl(path) && changed(path))
        .take(MAX_HELPERS)
        .collect()
}

/// A soma de uma tarefa. Uma resposta ocupa várias linhas, com o mesmo uso, e pode estar copiada no arquivo
/// de um ajudante: cada uma conta uma vez.
struct Tally {
    since_ms: u64,
    /// Quantos bytes ainda pode ler.
    budget: u64,
    counted: HashSet<String>,
    tokens: u64,
}

impl Tally {
    fn new(since_ms: u64, budget: u64) -> Self {
        Self {
            since_ms,
            budget,
            counted: HashSet::new(),
            tokens: 0,
        }
    }

    /// Soma as respostas de um arquivo, da última até a primeira de antes da tarefa.
    fn add(&mut self, file: impl Read + Seek) -> io::Result<()> {
        let mut lines = LinesFromEnd::new(file)?;
        while let Some(line) = lines.next(&mut self.budget)? {
            let Some(answer) = Answer::parse(&line) else {
                continue;
            };
            if answer.at_ms < self.since_ms {
                break;
            }
            let tokens = answer.usage.new_tokens();
            if self.counted.insert(answer.id) {
                self.tokens = self.tokens.saturating_add(tokens);
            }
        }
        Ok(())
    }
}

fn last_size(file: impl Read + Seek, mut budget: u64) -> io::Result<Option<u64>> {
    let mut lines = LinesFromEnd::new(file)?;
    while let Some(line) = lines.next(&mut budget)? {
        if is_compaction(&line) {
            return Ok(None);
        }
        let answer = Answer::parse(&line).filter(|a| !a.is_helper && a.model != NO_MODEL);
        if let Some(answer) = answer {
            return Ok(Some(answer.usage.all_tokens()));
        }
    }
    Ok(None)
}

/// Uma resposta do Claude.
struct Answer {
    id: String,
    model: String,
    at_ms: u64,
    /// Versões antigas do Claude Code gravam os ajudantes no arquivo da conversa.
    is_helper: bool,
    usage: Usage,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Usage {
    input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
    output_tokens: Option<u64>,
}

impl Usage {
    fn new_tokens(&self) -> u64 {
        [
            self.input_tokens,
            self.cache_creation_input_tokens,
            self.output_tokens,
        ]
        .into_iter()
        .flatten()
        .fold(0, u64::saturating_add)
    }

    fn all_tokens(&self) -> u64 {
        self.new_tokens()
            .saturating_add(self.cache_read_input_tokens.unwrap_or(0))
    }
}

impl Answer {
    /// `None` se a linha não é uma resposta (ou ainda está sendo gravada). O resto dela é pulado sem alocar.
    fn parse(line: &[u8]) -> Option<Self> {
        #[derive(Deserialize)]
        struct Line {
            #[serde(rename = "type")]
            kind: String,
            timestamp: String,
            #[serde(rename = "isSidechain", default)]
            is_sidechain: bool,
            message: Message,
        }
        #[derive(Deserialize)]
        struct Message {
            id: String,
            #[serde(default)]
            model: String,
            usage: Usage,
        }
        if !contains(line, b"\"usage\"") {
            return None;
        }
        let line: Line = serde_json::from_slice(line).ok()?;
        if line.kind != "assistant" {
            return None;
        }
        Some(Self {
            id: line.message.id,
            model: line.message.model,
            at_ms: epoch_millis(&line.timestamp)?,
            is_helper: line.is_sidechain,
            usage: line.message.usage,
        })
    }
}

/// A linha marca o ponto em que a memória da conversa foi compactada?
fn is_compaction(line: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Line {
        #[serde(rename = "type")]
        kind: String,
        subtype: String,
    }
    contains(line, b"\"compact_boundary\"")
        && serde_json::from_slice::<Line>(line)
            .is_ok_and(|line| line.kind == "system" && line.subtype == "compact_boundary")
}

fn contains(line: &[u8], text: &[u8]) -> bool {
    line.windows(text.len()).any(|window| window == text)
}

/// "2026-12-26T20:31:55.211Z", como o Claude Code grava (sempre em UTC), em milissegundos desde 1970.
fn epoch_millis(iso: &str) -> Option<u64> {
    let number = |from: usize, to: usize| -> Option<u64> {
        let digits = iso.get(from..to)?;
        let is_number = digits.bytes().all(|b| b.is_ascii_digit());
        is_number.then(|| digits.parse().ok())?
    };
    let has_shape = iso.len() == 24
        && [
            (4, "-"),
            (7, "-"),
            (10, "T"),
            (13, ":"),
            (16, ":"),
            (19, "."),
            (23, "Z"),
        ]
        .iter()
        .all(|&(at, mark)| iso.get(at..at + 1) == Some(mark));
    if !has_shape {
        return None;
    }
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
    let is_date = year >= 1970 && (1..=12).contains(&month) && (1..=31).contains(&day);
    let is_time = hour < 24 && minute < 60 && second <= 60;
    if !is_date || !is_time {
        return None;
    }
    // Dias desde 1970 no calendário gregoriano, com o ano começando em março (o dia bissexto fica no fim).
    let (year, month) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    let day_of_year = (153 * month + 2) / 5 + day - 1;
    let days = 365 * year + year / 4 - year / 100 + year / 400 + day_of_year - 719_468;
    Some((((days * 24 + hour) * 60 + minute) * 60 + second) * 1000 + number(20, 23)?)
}

/// As linhas de um arquivo, da última para a primeira.
struct LinesFromEnd<R> {
    source: R,
    /// Onde, no arquivo, começa o que já foi lido.
    position: u64,
    /// O que foi lido e ainda não saiu.
    pending: Vec<u8>,
}

impl<R: Read + Seek> LinesFromEnd<R> {
    fn new(mut source: R) -> io::Result<Self> {
        let position = source.seek(SeekFrom::End(0))?;
        Ok(Self {
            source,
            position,
            pending: Vec::new(),
        })
    }

    /// A linha anterior; `None` no começo do arquivo. Gasta `budget` com o que lê e falha quando ele acaba.
    fn next(&mut self, budget: &mut u64) -> io::Result<Option<Vec<u8>>> {
        let mut unsearched = self.pending.len();
        loop {
            let newline = self.pending[..unsearched].iter().rposition(|&b| b == b'\n');
            if let Some(at) = newline {
                let line = self.pending.split_off(at + 1);
                self.pending.truncate(at);
                return Ok(Some(line));
            }
            if self.position == 0 {
                let first = std::mem::take(&mut self.pending);
                return Ok((!first.is_empty()).then_some(first));
            }
            unsearched = self.read_previous(budget)?;
        }
    }

    /// Lê o trecho anterior e devolve o tamanho dele. Numa linha enorme, cada leitura dobra o que há.
    fn read_previous(&mut self, budget: &mut u64) -> io::Result<usize> {
        let size = self
            .position
            .min(CHUNK_BYTES.max(self.pending.len()) as u64);
        *budget = budget
            .checked_sub(size)
            .ok_or_else(|| io::Error::other("limite de leitura da conversa"))?;
        self.position -= size;
        self.source.seek(SeekFrom::Start(self.position))?;
        let size = size as usize;
        let mut chunk = vec![0; size];
        self.source.read_exact(&mut chunk)?;
        chunk.append(&mut self.pending);
        self.pending = chunk;
        Ok(size)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::time::Duration;

    /// 2026-12-26T12:00:00.000Z.
    const NOON_MS: u64 = 1_798_286_400_000;
    const PLENTY: u64 = u64::MAX;

    fn at(ms: u64) -> SystemTime {
        UNIX_EPOCH + Duration::from_millis(ms)
    }

    /// Uma resposta às 12h e tantos minutos: entrada, cache gravado, cache lido e saída.
    fn answer(id: &str, minute: u64, usage: [u64; 4]) -> String {
        answer_with(id, minute, usage, "claude-opus-5-6", false)
    }

    fn answer_with(id: &str, minute: u64, usage: [u64; 4], model: &str, sidechain: bool) -> String {
        let [input, created, read, output] = usage;
        format!(
            r#"{{"type":"assistant","isSidechain":{sidechain},"timestamp":"2026-12-26T12:{minute:02}:00.000Z","message":{{"id":"{id}","model":"{model}","content":[{{"type":"text","text":"\"usage\" é só texto"}}],"usage":{{"input_tokens":{input},"cache_creation_input_tokens":{created},"cache_read_input_tokens":{read},"output_tokens":{output},"service_tier":"standard"}}}}}}"#
        )
    }

    const BOUNDARY: &str =
        r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-26T12:30:00.000Z"}"#;
    const PROMPT: &str = r#"{"type":"user","timestamp":"2026-12-26T12:05:00.000Z","message":{"role":"user","content":"diz \"usage\" e \"compact_boundary\""}}"#;

    fn sum_since(minute: u64, files: &[String]) -> io::Result<u64> {
        let mut tally = Tally::new(NOON_MS + minute * 60_000, PLENTY);
        for file in files {
            tally.add(Cursor::new(file.as_bytes()))?;
        }
        Ok(tally.tokens)
    }

    fn size_of(lines: &[&str]) -> Option<u64> {
        last_size(Cursor::new(lines.join("\n").into_bytes()), PLENTY).unwrap()
    }

    fn all_lines(text: &[u8]) -> Vec<Vec<u8>> {
        let mut lines = LinesFromEnd::new(Cursor::new(text)).unwrap();
        let mut found = Vec::new();
        while let Some(line) = lines.next(&mut { PLENTY }).unwrap() {
            found.push(line);
        }
        found
    }

    // ---- leitura do fim para o começo ----

    #[test]
    fn linhas_saem_da_ultima_para_a_primeira() {
        assert_eq!(
            all_lines(b"um\ndois\n\ntres\n"),
            [&b""[..], b"tres", b"", b"dois", b"um"]
        );
        assert_eq!(all_lines(b"sem quebra"), [b"sem quebra"]);
        assert!(all_lines(b"").is_empty());
    }

    #[test]
    fn linhas_maiores_que_um_trecho_e_quebras_na_borda_saem_inteiras() {
        for extra in [0, 1, 2] {
            let first = vec![b'a'; CHUNK_BYTES - 1 + extra];
            let huge = vec![b'b'; CHUNK_BYTES * 5 + extra];
            let text = [&first[..], b"\n", &huge, b"\nfim"].concat();
            assert_eq!(all_lines(&text), [b"fim".to_vec(), huge, first], "{extra}");
        }
    }

    #[test]
    fn o_limite_de_leitura_vira_erro_e_nao_conta_pela_metade() {
        let text = vec![b'\n'; CHUNK_BYTES * 3];
        let mut lines = LinesFromEnd::new(Cursor::new(&text)).unwrap();
        let mut budget = CHUNK_BYTES as u64 * 2;
        let failed = std::iter::from_fn(|| lines.next(&mut budget).transpose()).any(|r| r.is_err());
        assert!(failed);
        assert_eq!(budget, 0);
    }

    // ---- horas ----

    #[test]
    fn hora_do_arquivo_vira_milissegundos() {
        assert_eq!(epoch_millis("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(
            epoch_millis("2024-02-29T23:59:59.999Z"),
            Some(1_709_251_199_999)
        );
        assert_eq!(
            epoch_millis("2024-03-01T00:00:00.000Z"),
            Some(1_709_251_200_000)
        );
        assert_eq!(epoch_millis("2026-12-26T12:00:00.000Z"), Some(NOON_MS));
    }

    #[test]
    fn hora_fora_do_formato_e_recusada() {
        for text in [
            "",
            "2026-12-26",
            "2026-12-26T12:00:00.000",
            "2026-12-26T12:00:00.000+",
            "2026-13-26T12:00:00.000Z",
            "2026-00-26T12:00:00.000Z",
            "2026-12-26T24:00:00.000Z",
            "+026-12-26T12:00:00.000Z",
            "1969-12-31T23:59:59.999Z",
            "2026-12-2éT12:00:00.00Z",
        ] {
            assert_eq!(epoch_millis(text), None, "{text}");
        }
    }

    // ---- soma da tarefa ----

    #[test]
    fn soma_so_o_que_e_novo_desde_o_comeco_da_tarefa() {
        let file = [
            answer("antes", 4, [9, 9_000, 9, 9]),
            PROMPT.to_owned(),
            answer("a", 5, [1, 200, 50_000, 30]),
            answer("b", 6, [2, 100, 60_000, 40]),
        ]
        .join("\n");
        assert_eq!(sum_since(5, &[file]).unwrap(), 373);
    }

    #[test]
    fn cada_resposta_conta_uma_vez_mesmo_em_varias_linhas_e_arquivos() {
        let main = [
            answer("a", 5, [1, 200, 0, 30]),
            answer("a", 5, [1, 200, 0, 30]),
        ]
        .join("\n");
        let helper = [
            answer("a", 5, [1, 200, 0, 30]),
            answer("h", 6, [0, 1_000, 0, 9]),
        ]
        .join("\n");
        assert_eq!(sum_since(5, &[main, helper]).unwrap(), 1_240);
    }

    #[test]
    fn linha_cortada_ou_estranha_e_ignorada() {
        let whole = answer("a", 5, [1, 2, 3, 4]);
        let file = [
            whole.clone(),
            r#"{"type":"assistant","message":{"usage":{}}}"#.to_owned(),
            r#"{"usage" lixo"#.to_owned(),
            whole.replace("\"a\"", "\"b\"")[..whole.len() - 9].to_owned(),
        ]
        .join("\n");
        assert_eq!(sum_since(0, &[file]).unwrap(), 7);
    }

    #[test]
    fn uso_nulo_ou_enorme_nao_quebra_a_conta() {
        let huge = answer("a", 5, [u64::MAX, 5, 5, 5]);
        let null = answer("b", 6, [7, 1, 1, 1]).replace(":7,", ":null,");
        assert_eq!(sum_since(0, &[huge, null]).unwrap(), u64::MAX);
    }

    #[test]
    fn para_na_primeira_resposta_de_antes_da_tarefa() {
        // O lixo do começo do arquivo não cabe no limite: só passa se não for lido.
        let file = [
            "x".repeat(CHUNK_BYTES * 4),
            answer("antes", 1, [1, 1, 1, 1]),
            answer("a", 5, [1, 2, 3, 4]),
        ]
        .join("\n");
        let mut tally = Tally::new(NOON_MS + 5 * 60_000, CHUNK_BYTES as u64);
        tally.add(Cursor::new(file.as_bytes())).unwrap();
        assert_eq!(tally.tokens, 7);
    }

    // ---- tamanho da conversa ----

    #[test]
    fn tamanho_e_o_da_ultima_resposta_com_o_que_foi_relido() {
        let old = answer("a", 5, [1, 1, 1, 1]);
        let last = answer("b", 6, [2, 5_000, 180_000, 800]);
        assert_eq!(size_of(&[&old, &last, PROMPT, ""]), Some(185_802));
        assert_eq!(size_of(&[PROMPT]), None);
        assert_eq!(size_of(&[]), None);
    }

    #[test]
    fn mensagem_do_proprio_claude_code_e_de_ajudante_nao_dizem_o_tamanho() {
        let real = answer("a", 5, [1, 2, 3, 4]);
        let synthetic = answer_with("s", 6, [0; 4], NO_MODEL, false);
        let helper = answer_with("h", 7, [9; 4], "claude-haiku-5-5", true);
        assert_eq!(size_of(&[&real, &synthetic, &helper]), Some(10));
    }

    #[test]
    fn depois_de_compactar_o_tamanho_so_volta_com_a_proxima_resposta() {
        let before = answer("a", 5, [1, 2, 300_000, 4]);
        let after = answer("b", 31, [1, 2, 20_000, 4]);
        assert_eq!(size_of(&[&before, BOUNDARY, PROMPT]), None);
        assert_eq!(size_of(&[&before, BOUNDARY, PROMPT, &after]), Some(20_007));
    }

    // ---- que arquivos podem ser lidos ----

    #[test]
    fn so_aceita_conversa_dentro_da_pasta_do_claude_code() {
        let root = Path::new(r"C:\Users\ana\.claude\projects");
        for path in [
            r"C:\Users\ana\.claude\projects\C--app\s1.jsonl",
            r"c:\users\ANA\.claude\Projects\C--app\s1.JSONL",
            "C:/Users/ana/.claude/projects/C--app/s1.jsonl",
        ] {
            assert!(is_transcript_of(root, Path::new(path)), "{path}");
        }
        for path in [
            "",
            "s1.jsonl",
            r"projects\C--app\s1.jsonl",
            r"C:\Users\ana\.claude\projects",
            r"C:\Users\ana\.claude\settings.json",
            r"C:\Users\ana\.claude\projects\C--app\s1.json",
            r"C:\Users\ana\.claude\projects-2\s1.jsonl",
            r"C:\Users\ana\.claude\projects\..\outra\s1.jsonl",
            r"C:\Users\ana\.claude\projects\C--app\..\..\..\s1.jsonl",
            r"D:\Users\ana\.claude\projects\C--app\s1.jsonl",
            r"\\servidor\ana\.claude\projects\C--app\s1.jsonl",
            r"\\?\C:\Users\ana\.claude\projects\C--app\s1.jsonl",
            r"\Users\ana\.claude\projects\C--app\s1.jsonl",
        ] {
            assert!(!is_transcript_of(root, Path::new(path)), "{path}");
        }
    }

    struct Fixture {
        dir: tempfile::TempDir,
        transcripts: Transcripts,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().join("projects");
            fs::create_dir_all(root.join("app")).unwrap();
            let transcripts = Transcripts::new(Some(root));
            Self { dir, transcripts }
        }

        /// Grava um arquivo dentro da pasta de teste e devolve o caminho dele.
        fn write(&self, name: &str, lines: &[String]) -> String {
            let path = self.dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, lines.join("\n") + "\n").unwrap();
            path.to_str().unwrap().to_owned()
        }
    }

    #[test]
    fn conta_a_conversa_e_os_ajudantes_que_trabalharam_na_tarefa() {
        let f = Fixture::new();
        let main = f.write("projects/app/s1.jsonl", &[answer("a", 5, [1, 2, 90, 4])]);
        f.write(
            "projects/app/s1/subagents/agent-1.jsonl",
            &[answer("h", 6, [10, 20, 90, 40])],
        );
        f.write(
            "projects/app/s1/subagents/agent-1.meta.json",
            &[answer("x", 6, [9; 4])],
        );
        f.write(
            "projects/app/s2/subagents/agent-2.jsonl",
            &[answer("y", 6, [9; 4])],
        );
        f.transcripts.remember("s1", &main);

        assert_eq!(f.transcripts.task_tokens("s1", at(NOON_MS)), Some(77));
        assert_eq!(f.transcripts.conversation_tokens("s1"), Some(97));
        // Nenhuma resposta depois disso: sem conta, em vez de zero.
        assert_eq!(f.transcripts.task_tokens("s1", at(NOON_MS + 600_000)), None);
    }

    #[test]
    fn conversa_desconhecida_ou_sem_arquivo_fica_sem_conta() {
        let f = Fixture::new();
        let missing = f.dir.path().join(r"projects\app\nada.jsonl");
        f.transcripts.remember("s1", missing.to_str().unwrap());
        for session in ["s1", "s2", ""] {
            assert_eq!(f.transcripts.task_tokens(session, at(0)), None);
            assert_eq!(f.transcripts.conversation_tokens(session), None);
        }
    }

    #[test]
    fn arquivo_de_fora_da_pasta_nao_e_guardado() {
        let f = Fixture::new();
        let outside = f.write("fora/s1.jsonl", &[answer("a", 5, [1, 2, 3, 4])]);
        f.transcripts.remember("s1", &outside);
        assert!(f.transcripts.find("s1").is_none());
        let nowhere = Transcripts::new(None);
        nowhere.remember("s1", &outside);
        assert!(nowhere.find("s1").is_none());
    }

    /// Junções não exigem modo desenvolvedor nem administrador (ao contrário dos links simbólicos).
    #[test]
    fn juncao_que_sai_da_pasta_nao_e_seguida() {
        let f = Fixture::new();
        f.write("fora/s1.jsonl", &[answer("a", 5, [1, 2, 3, 4])]);
        let junction = f.dir.path().join("projects").join("atalho");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(f.dir.path().join("fora"))
            .output()
            .unwrap();
        assert!(made.status.success(), "mklink falhou");
        let path = junction.join("s1.jsonl");
        assert!(path.is_file(), "a junção funciona");
        f.transcripts.remember("s1", path.to_str().unwrap());
        assert!(f.transcripts.find("s1").is_some());
        assert_eq!(f.transcripts.conversation_tokens("s1"), None);
        assert_eq!(f.transcripts.task_tokens("s1", at(0)), None);
    }

    #[test]
    fn guarda_as_conversas_mais_recentes_e_o_ultimo_arquivo_de_cada_uma() {
        let f = Fixture::new();
        let path = |name: &str| f.dir.path().join("projects").join(name);
        let remember = |session: &str, name: &str| {
            f.transcripts
                .remember(session, path(name).to_str().unwrap());
        };
        remember("s0", "velho.jsonl");
        remember("s1", "s1.jsonl");
        remember("s0", "novo.jsonl");
        assert_eq!(f.transcripts.find("s0"), Some(path("novo.jsonl")));
        for i in 0..MAX_CONVERSATIONS - 1 {
            remember(&format!("n{i}"), "x.jsonl");
        }
        assert!(f.transcripts.find("s1").is_none());
        assert!(f.transcripts.find("s0").is_some());
    }
}
