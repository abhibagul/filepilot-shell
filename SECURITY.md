# Security Policy

## Reporting a Vulnerability

We take the security of this project seriously. If you discover a security vulnerability, please do **NOT** open a public GitHub issue. Publicly disclosing a vulnerability makes it easier for attackers to exploit it before a fix is available.

Instead, please report it responsibly by using one of the following methods:
* **GitHub Private Security Advisory:** Submit a draft security advisory directly through the "Security" tab of this repository on GitHub.
* **Email:** If a dedicated email is set up in the future, it will be posted here. Currently, please use the private security advisory feature on GitHub.

When reporting, please include:
* A detailed description of the vulnerability and its potential impact.
* Detailed steps to reproduce the issue (and a proof-of-concept script/exploit if possible).
* Any potential mitigation steps you have identified.

We will acknowledge receipt of your report within 48 hours and work to provide a fix or mitigation guidance as quickly as possible.

## Supported Versions

Only the current release and the main branch of this repository are actively supported with security updates and bug fixes:

| Version | Supported |
| ------- | --------- |
| Current / `main` | Yes |
| All older versions | No |

## Credential Handling & Architecture

This application employs industry-standard best practices to ensure client synchronization profiles and credentials are secure:
* **Encryption at Rest:** All connection profiles (passwords, private keys, options) are encrypted at rest using AES-256-GCM.
* **Envelope Encryption:** Each Vault Group is provisioned with a unique Data Encryption Key (DEK). This DEK is wrapped using a Master Key Encryption Key (KEK) and stored securely.
* **Bring Your Own KMS (BYOK):** Enterprise customers can configure the microservice to offload wrap/unwrap operations remotely to customer-managed KMS systems (AWS KMS, Azure Key Vault, or HashiCorp Vault), ensuring KEK material never resides in the application environment itself.

## Known Security Limitations & Tradeoffs

Please review these documented trade-offs before deploying this service in production:
* **SQLite Database Constraints:** SQLite does not enforce database-level deletion prevention triggers effectively, since any user or process with direct write access to the `.db` file can modify, overwrite, or delete the file entirely. For high-security environments requiring strict tamper-evidence and deletion-prevention guarantees, **PostgreSQL** or **MySQL** must be used, with database-user privileges configured to block `DELETE` / `DROP` / `TRUNCATE` actions.
* **Local KEK Fallback:** By default, the application falls back to storing KEK material in a local `.vault_key` file. This fallback is designed for quick-start and testing purposes only and **must not** be used in production.
