use std::net::SocketAddr;
use tokio::net::{TcpListener, TcpStream};
use tokio::io::{copy_bidirectional, AsyncReadExt, AsyncWriteExt};
use tracing::{info, error};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyType {
    Socks5,
    Http,
}

#[derive(Debug, Clone)]
pub struct ProxyConfig {
    pub proxy_type: ProxyType,
    pub proxy_host: String,
    pub proxy_port: u16,
}

/// Spawns a local TCP port forwarder that tunnels traffic to `target_host:target_port`
/// via the configured SOCKS5 or HTTP proxy. Returns the local SocketAddr to connect to.
pub async fn start_proxy_tunnel(
    proxy: ProxyConfig,
    target_host: String,
    target_port: u16,
) -> Result<(SocketAddr, tokio::sync::oneshot::Sender<()>), std::io::Error> {
    // Bind to local ephemeral port
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let local_addr = listener.local_addr()?;
    
    let (shutdown_tx, mut shutdown_rx) = tokio::sync::oneshot::channel::<()>();

    tokio::spawn(async move {
        tokio::select! {
            res = accept_and_tunnel(listener, proxy, target_host, target_port) => {
                if let Err(e) = res {
                    error!("Proxy tunnel error: {}", e);
                }
            }
            _ = &mut shutdown_rx => {
                info!("Proxy tunnel shutdown requested");
            }
        }
    });

    Ok((local_addr, shutdown_tx))
}

async fn accept_and_tunnel(
    listener: TcpListener,
    proxy: ProxyConfig,
    target_host: String,
    target_port: u16,
) -> Result<(), std::io::Error> {
    // We only need to accept one connection from our client provider
    let (mut client_socket, _) = listener.accept().await?;
    
    // Connect to the proxy server
    let mut proxy_socket = TcpStream::connect((proxy.proxy_host.as_str(), proxy.proxy_port)).await?;

    // Perform handshake
    match proxy.proxy_type {
        ProxyType::Socks5 => {
            perform_socks5_handshake(&mut proxy_socket, &target_host, target_port).await?;
        }
        ProxyType::Http => {
            perform_http_handshake(&mut proxy_socket, &target_host, target_port).await?;
        }
    }

    // Bidirectional copy
    let _ = copy_bidirectional(&mut client_socket, &mut proxy_socket).await;
    Ok(())
}

async fn perform_socks5_handshake(
    stream: &mut TcpStream,
    host: &str,
    port: u16,
) -> Result<(), std::io::Error> {
    // 1. Send SOCKS5 greeting: Version 5, 1 Auth Method (0x00 = No Auth)
    stream.write_all(&[0x05, 0x01, 0x00]).await?;

    // 2. Read response
    let mut response = [0u8; 2];
    stream.read_exact(&mut response).await?;
    if response[0] != 0x05 || response[1] != 0x00 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::Other,
            "SOCKS5 authentication failed or unsupported",
        ));
    }

    // 3. Send Connection Request
    // Version 5, Command 1 (CONNECT), Reserved 0, Address Type 3 (Domain Name)
    let host_bytes = host.as_bytes();
    let host_len = host_bytes.len();
    if host_len > 255 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Host name too long",
        ));
    }

    let mut request = Vec::new();
    request.extend_from_slice(&[0x05, 0x01, 0x00, 0x03, host_len as u8]);
    request.extend_from_slice(host_bytes);
    request.extend_from_slice(&port.to_be_bytes());
    stream.write_all(&request).await?;

    // 4. Read reply
    let mut reply_header = [0u8; 4];
    stream.read_exact(&mut reply_header).await?;
    if reply_header[0] != 0x05 || reply_header[1] != 0x00 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("SOCKS5 connection failed with code {}", reply_header[1]),
        ));
    }

    // Skip the bound address returned in reply
    let addr_type = reply_header[3];
    match addr_type {
        0x01 => {
            let mut buf = [0u8; 6];
            stream.read_exact(&mut buf).await?;
        }
        0x03 => {
            let len = stream.read_u8().await?;
            let mut buf = vec![0u8; len as usize + 2];
            stream.read_exact(&mut buf).await?;
        }
        0x04 => {
            let mut buf = [0u8; 18];
            stream.read_exact(&mut buf).await?;
        }
        _ => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                "Unknown SOCKS5 address type",
            ));
        }
    }

    Ok(())
}

async fn perform_http_handshake(
    stream: &mut TcpStream,
    host: &str,
    port: u16,
) -> Result<(), std::io::Error> {
    let request = format!(
        "CONNECT {}:{} HTTP/1.1\r\nHost: {}:{}\r\nProxy-Connection: Keep-Alive\r\n\r\n",
        host, port, host, port
    );
    stream.write_all(request.as_bytes()).await?;

    let mut buf = [0u8; 1024];
    let n = stream.read(&mut buf).await?;
    let resp = String::from_utf8_lossy(&buf[..n]);
    if resp.contains("200 Connection established") || resp.contains("200 OK") || resp.contains("200 Connection Established") {
        Ok(())
    } else {
        Err(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("HTTP Proxy CONNECT failed: {}", resp),
        ))
    }
}
