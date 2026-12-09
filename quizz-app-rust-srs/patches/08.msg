fix(deploy): accept OPAQUE_SERVER_SETUP however it was copied

The server reads the value as base64url without padding. setup.sh now
decodes a value that was base64-encoded once more (as a build log
prints it), converts padded standard base64, and asks again for
anything else, before the start check runs.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

