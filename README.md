# mcp-notion

> **Read-only Notion MCP server with markdown-first page rendering.** Built for Claude Code, Claude Desktop, and any MCP client. Returns *clean markdown*, not raw Notion JSON.

Most Notion MCPs hand back the raw API JSON — verbose, hard for an LLM to reason over, and a context-window killer. This one converts pages into proper markdown with frontmatter, supports the 15+ block types you actually use, and exposes lightweight workspace analytics.

## Tools

| Tool | What it does |
|------|--------------|
| `search_workspace` | Full-text search across all visible pages + databases |
| `get_page` | Fetch a page's properties + full content tree as clean markdown |
| `list_databases` | List all databases the integration can see, with property schemas |
| `query_database` | Query a database with Notion filter/sort syntax — returns row summaries |
| `recent_changes` | Pages edited in the last N days, newest first (great for digests) |

All tools are **read-only**. This server cannot create, modify, or delete pages, databases, or blocks.

## Block coverage

Renders these block types as markdown: `paragraph`, `heading_1/2/3`, `bulleted_list_item`, `numbered_list_item`, `to_do`, `quote`, `callout`, `code`, `divider`, `image`, `bookmark`, `embed`, `link_preview`, `child_page`, `child_database`. Nested blocks are rendered with indent. Tables and database views are referenced but not expanded inline (use `query_database` for those).

## Install

```bash
npm install -g @mikael661/mcp-notion
```

Or via `npx` (no install):

```bash
NOTION_TOKEN=secret_... npx -y @mikael661/mcp-notion
```

## Connect to Notion

1. Create an internal integration at [notion.so/my-integrations](https://www.notion.so/my-integrations).
2. Copy the integration's secret (`secret_...`) — that's your `NOTION_TOKEN`.
3. **Important:** in Notion, share each page or database you want exposed with the integration. Otherwise the integration sees nothing.

## Add to Claude Code

Edit `~/.claude.json`:

```json
{
  "mcpServers": {
    "notion": {
      "command": "npx",
      "args": ["-y", "@mikael661/mcp-notion"],
      "env": {
        "NOTION_TOKEN": "secret_..."
      }
    }
  }
}
```

Restart Claude Code, then verify:

> *"Use search_workspace with an empty query to show me my recent Notion items."*

## Add to Claude Desktop

Same JSON, in `claude_desktop_config.json`:

- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

## Example session

```
You: What did the team change in Notion this week?
Claude (uses recent_changes): … 12 pages updated in the last 7 days …

You: Pull the full content of the "Q2 Roadmap" one as markdown.
Claude (uses get_page): … clean markdown with frontmatter, properties, body …

You: From our "Tasks" database, show me everything assigned to me with status = In Progress.
Claude (uses query_database): … structured rows …
```

## Why a third-party Notion MCP?

Anthropic's first-party Notion connector and several community MCPs exist. This one differs by:

- **Markdown output by default** — pages return as readable markdown, not raw JSON.
- **Workspace analytics** — `recent_changes` is a primitive most don't expose.
- **Lightweight** — single-file Node server, no Python, runs via `npx`.

## License

MIT — see [LICENSE](LICENSE).

## About

Built by [@Mikael661](https://github.com/Mikael661) — independent MCP / Claude Code integration specialist.

If you want a custom MCP for an internal tool, an audit of your existing Claude Code setup, or a workflow buildout for your team — get in touch.
