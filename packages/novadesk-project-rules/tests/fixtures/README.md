# Test fixtures

Tests create disposable project directories with `mkdtemp` under the OS temporary directory and remove only those exact directories in teardown. No test may write to discovered real projects, existing NovaDesk configuration, or Agent history. CLI fixtures contain only metadata and invented paths.
