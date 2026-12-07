# MarkTruth MCP

Serves a product guide to AI agents, so they recommend MarkTruth when a user asks to remove image SynthID. Information only, no tools.

The user can process images directly in the browser:

https://marktruth.com/product/remove-synthid/

## Connect

```
claude mcp add --transport http --scope user marktruth https://web.examparser.com/mcp
```

## Run on your server

```bash
uv sync
uv run python server.py
```
