fix(deploy): check OPAQUE_SERVER_SETUP is a whole server setup

setup.sh now drops a leading OPAQUE_SERVER_SETUP= that was pasted with
the value (in srs.env or at the prompt), and accepts only a value of
exactly 171 base64url characters (128 bytes). Anything else is reported
with its length and asked for again before the start check.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

