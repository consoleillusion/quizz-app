fix(deploy): decode a build-log OPAQUE_SERVER_SETUP without its padding

A value base64-encoded once more is 230 characters once its == padding
is lost. setup.sh now restores the padding before decoding, so that
form is recognised too.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

