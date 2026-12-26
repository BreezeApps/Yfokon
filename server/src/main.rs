use std::{path::Path, process::ExitCode, sync::Arc};

use yfokon_server::{AppState, config::Config, maintenance, serve};

const USAGE: &str = "Usage: yfokon-server                 start the server
       yfokon-server backup <file>   copy the data to a new file
       yfokon-server restore <file>  replace the data with a copy";

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt().with_target(false).init();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        [] => run().await,
        ["backup", file] => data_dir().and_then(|dir| maintenance::backup(&dir, Path::new(file))),
        ["restore", file] => data_dir().and_then(|dir| maintenance::restore(&dir, Path::new(file))),
        _ => Err(USAGE.into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn data_dir() -> Result<std::path::PathBuf, String> {
    std::env::var_os("DATA_DIR").map(Into::into).ok_or("DATA_DIR is missing".into())
}

async fn run() -> Result<(), String> {
    let config = Config::from_vars(|key| std::env::var(key).ok())?;
    let (listen, url) = (config.listen, config.public_url.clone());
    let state = Arc::new(AppState::open(config)?);
    let listener = tokio::net::TcpListener::bind(listen)
        .await
        .map_err(|error| format!("Cannot listen on {listen}: {error}"))?;
    tracing::info!("Yfokon listens on {listen} for {url}");
    serve(listener, state).await.map_err(|error| error.to_string())
}
