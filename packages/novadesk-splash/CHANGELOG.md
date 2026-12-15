# Changelog

## 0.2.0

- Add a settings panel on the Splash provider page and in Settings → Plugins to switch between managed and external mode and edit options with validation.
- Show the resident model, active requests, release countdown and installed model count on the provider card; external mode shows whether the service is reachable.
- Add "Release model" and "Rescan models" card actions on NovaDesk versions that support them.
- Skip the disk scan for requests to an already running model; rescan only before starting a process or for unknown models, and share concurrent scans.
- Treat `null` and empty option values as unset.
- Localize plugin strings to English or Chinese from the system locale.
- Add NovaDesk display name, bilingual summary and package description.
- Raise the default context window to 262144 tokens (256K), capped by each installed model's declared window; explicit context options still take precedence.

## 0.1.0

- Detect local-path CLI support before starting Splash; installed versions without it use the model ID in offline mode.
- Discover installed Splash assemblies from disk and refresh the provider catalog without starting inference.
- Route requests to the selected local model, draining active streams before switching processes.
- Enable managed local Splash without asking for an API key, using NovaDesk's keyless authorization method.
- Add a NovaDesk/OpenCode Splash provider with lazy startup, shared requests and stream-aware idle shutdown.
- Supervise owned process groups across host exit, including SIGKILL; allow externally managed services without taking process ownership.
- Configure model, context, vision, memory arguments and startup/idle deadlines.
