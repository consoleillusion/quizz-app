fix(deploy): let the srs server write to its volumes

The data copy left the srs-data folder owned by root, so the server
(user 10001) could not create its WAL files and never became ready.
setup.sh now gives both volumes to that user before every start, times
out instead of waiting forever, and prints the services' status and the
server's log when the server does not come up.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

