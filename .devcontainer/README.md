# Development container

Rebuild the container after changing its configuration. The Java feature installs
Java 25 using Liberica Native Image Kit, including `native-image`, and Maven.

Maven's local repository is not mounted persistently. Rebuilding the devcontainer
may discard its downloaded dependencies and locally installed project artifacts.
The next Maven build will download dependencies again; rebuild and install the
project reactor when locally installed artifacts are needed. No host Maven cache
mount is required.

The Docker outside-of-Docker feature installs the Docker CLI and connects it to
the host Docker daemon through the host's `/var/run/docker.sock`. Ensure the host
daemon is running and its socket is accessible before rebuilding. After rebuilding,
check `java -version`, `native-image --version`, and `docker version` in the
container; `docker version` must show both client and server information.

For rootless Docker, the host socket is usually under `/run/user/<uid>/docker.sock`
instead. Override the feature's socket mount to map the actual host socket to
`/var/run/docker-host.sock` in the container; see the
[feature documentation](https://github.com/devcontainers/features/tree/main/src/docker-outside-of-docker#rootless-docker-support).
Remote Docker hosts and Docker Desktop may require additional configuration.

Access to the Docker socket grants powerful control over the host, typically
equivalent to root access for a rootful daemon. Only open trusted repositories in
this container. Docker bind-mount paths are resolved by the host daemon, not by
the devcontainer; see the feature documentation for workspace mount options.