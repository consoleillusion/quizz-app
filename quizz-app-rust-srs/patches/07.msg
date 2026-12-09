fix(deploy): add the server settings missing from an existing srs.env

setup.sh wrote SRS_TRANSPORT, SRS_CORS_ORIGINS and SRS_TRUSTED_PROXY_HOPS
only when it created srs.env, so a file made another way lacked them and
the server fell back to the Noise transport. Each is now added when
missing; values already in the file are kept.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

