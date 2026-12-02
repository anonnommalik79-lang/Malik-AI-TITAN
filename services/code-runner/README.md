# Malik code runner

The chat server uses `MALIK_CODE_EXECUTION_URL` and `MALIK_CODE_EXECUTION_TOKEN` to call the existing version 1 execution protocol. The runner is an optional separate Node service for an isolated Linux host with Docker. Use a dedicated rootless engine with resource controllers enabled and an isolation runtime such as gVisor when available. The runner listens on loopback by default. Terminate TLS in a private ingress or a separate reverse proxy, and configure the chat server with its HTTPS `/execute` endpoint. The chat web service requires no Docker access.

Build the job images ahead of time from this directory.

```sh
docker build --target basic -t malik-code-runner:basic .
docker build --target compilers -t malik-code-runner:compilers .
```

Set `CODE_RUNNER_TOKEN` to the same random secret as the chat service. Set `CODE_RUNNER_COMPILER_IMAGE=malik-code-runner:compilers` to enable the optional compilers. When configured, `CODE_RUNNER_OCI_RUNTIME` selects the preinstalled Docker runtime. Start the service with `node server.mjs`. The authenticated `GET /capabilities` endpoint lists the configured languages. Each `POST /execute` accepts one source file, stdin, and time and output limits. Third-party packages are unavailable and dependencies are never installed during a job.

The basic image handles standard-library Python, Node.js ES modules and Node.js TypeScript scripts. The compiler image adds C17, C++20, Go, Rust, Java (entry class `Main`), Bash, in-memory SQLite and R. SQLite receives queries in its own stdin and runs with the shell's safe mode. Set `MALIK_CODE_EXECUTION_LANGUAGES=python,javascript,typescript` on the chat service for the basic image. Append `c,cpp,go,rust,java,bash,sql,r` for the compiler image.

The runner needs a Linux host that enforces the configured CPU, memory and process limits. Verify the container lifecycle, network isolation and enforced limits on that host before admitting public traffic. Docker flags and HTTP protocol behavior can be tested locally with `node --test services/code-runner/*.test.mjs` from the repository root.
