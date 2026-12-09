fix: count answers whose time the server sends as a number

The SRS server sends date-times as milliseconds since 1970, and the
statistics read answer times with Date.parse, which gives NaN for a
number, so every answer that came from the server dropped out of the
dashboard. Answer times are now read with new Date(...).getTime(), and
answers fetched from the server are stored with ISO times.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_0175b166ZJrREdUqsDmNh3wM

