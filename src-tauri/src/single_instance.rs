//! Um ClaudePet por usuário. Dois abertos disputariam a porta: o segundo ficaria na tela sem receber
//! nenhum evento. Abrir de novo só avisa o que já está aberto, que volta a aparecer se estava oculto.

use std::io;
use std::thread;

use crate::win32::NamedSignal;

/// O de desenvolvimento tem o próprio nome, para não ser confundido com o instalado.
const SIGNAL: &str = if cfg!(debug_assertions) {
    r"Local\ClaudePet-dev"
} else {
    r"Local\ClaudePet"
};

pub enum Launch {
    /// Este é o único aberto; o valor precisa viver enquanto o app estiver aberto.
    First(Instance),
    /// Já havia um aberto, que foi avisado (se não roda como administrador).
    AlreadyRunning,
}

pub struct Instance(NamedSignal);

pub fn acquire() -> io::Result<Launch> {
    acquire_named(SIGNAL)
}

fn acquire_named(name: &str) -> io::Result<Launch> {
    let (signal, existed) = match NamedSignal::open(name) {
        Ok(opened) => opened,
        // O sinal existe, mas é de um ClaudePet aberto como administrador: não dá para avisá-lo.
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            return Ok(Launch::AlreadyRunning);
        }
        Err(error) => return Err(error),
    };
    if existed {
        signal.notify()?;
        return Ok(Launch::AlreadyRunning);
    }
    Ok(Launch::First(Instance(signal)))
}

impl Instance {
    /// Chama `on_reopen` cada vez que o usuário tenta abrir outro ClaudePet.
    pub fn listen(self, on_reopen: impl Fn() + Send + 'static) -> io::Result<()> {
        thread::Builder::new()
            .name("claudepet-instancia".into())
            .spawn(move || loop {
                match self.0.wait() {
                    Ok(()) => on_reopen(),
                    Err(error) => {
                        log_error!("app", "parei de esperar outras aberturas: {error}");
                        // Mantém o sinal aberto: sem ele, um segundo ClaudePet abriria.
                        loop {
                            thread::park();
                        }
                    }
                }
            })
            .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn a_segunda_abertura_avisa_a_primeira_e_nao_fica() {
        let name = format!(r"Local\ClaudePet-teste-{}", std::process::id());
        let Launch::First(first) = acquire_named(&name).unwrap() else {
            panic!("devia ser a primeira");
        };
        let (sender, reopened) = mpsc::channel();
        first.listen(move || sender.send(()).unwrap()).unwrap();

        for _ in 0..2 {
            assert!(matches!(
                acquire_named(&name).unwrap(),
                Launch::AlreadyRunning
            ));
            reopened.recv_timeout(Duration::from_secs(5)).unwrap();
        }
    }

    #[test]
    fn depois_que_o_primeiro_fecha_outro_pode_abrir() {
        let name = format!(r"Local\ClaudePet-teste-fecha-{}", std::process::id());
        drop(acquire_named(&name).unwrap());
        assert!(matches!(acquire_named(&name).unwrap(), Launch::First(_)));
    }
}
