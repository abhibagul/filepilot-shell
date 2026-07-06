use clap::{Parser, Subcommand};

/// FilePilot CLI — file transfer companion tool.
/// Shares config and profiles with the FilePilot GUI application.
#[derive(Parser)]
#[command(name = "filepilot", version, about)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// List files in a remote directory
    Ls {
        /// Connection profile name or URI (e.g., sftp://user@host/path)
        target: String,
    },
    /// List saved connection profiles
    Profiles,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();

    let cli = Cli::parse();

    match cli.command {
        Commands::Ls { target } => {
            println!("TODO: List files at {}", target);
        }
        Commands::Profiles => {
            println!("TODO: List saved profiles");
        }
    }

    Ok(())
}
