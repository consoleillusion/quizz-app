feat(deploy): run the Rust srs server in a Podman pod behind Tailscale Funnel

deploy/srs/ builds the srs program from source into an empty image and
runs it as a Quadlet pod with a Tailscale sidecar, on an embedded SQLite
file. setup.sh moves the data and Tailscale identity from the sqld pod
(checking every table's row count against sqld), installs the srs-pod
user service and sets PUBLIC_SRS_URL in Vercel. The host needs only
Podman; Bun and the Vercel CLI run in a throwaway container.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

