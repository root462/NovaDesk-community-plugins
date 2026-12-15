# Security

## Credentials

This repository must never contain a Croli local route, API key, access token, or other live credential.

The plugin keeps the local API key in NovaDesk's account store. Automatic discovery reads credentials only from:

- environment variables
- the current user's NovaDesk provider configuration
- Croli logs and SQLite data under the current user's data directory

Credentials are never written back to those files by this plugin.

## Network boundary

Discovered and manually entered endpoints must use `localhost`, `127.0.0.1`, or `::1`. This prevents a local credential from being sent to a remote host.

## Reporting

Please report a suspected credential leak privately through GitHub Security Advisories. Rotate or restart the affected Croli local bridge before sharing logs.
