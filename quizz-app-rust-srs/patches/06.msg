fix(deploy): check every setting before stopping anything

setup.sh now asks on the terminal for any secret that is missing or
empty (as `vercel env pull` writes a Sensitive variable), strips quotes
that Podman would pass on literally, and starts the server once on a
throwaway database before the sqld pod is stopped, so bad settings fail
in seconds with the server's own message. If the pod's server still
does not start, it prints the server's journal and a foreground run.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

