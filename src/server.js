#!/usr/bin/env node
/**
 * mcp-notion — read-only Notion MCP server with markdown-first rendering.
 *
 * Five tools, all read-only:
 *   search_workspace   — full-text search across pages and databases
 *   get_page           — fetch a page (and all child blocks) as clean markdown
 *   list_databases     — list all databases the integration can see
 *   query_database     — query a database with Notion filter/sort syntax
 *   recent_changes     — pages edited in the last N days, newest first
 *
 * Connect: requires a Notion internal integration token (NOTION_TOKEN).
 * Pages and DBs must be explicitly shared with that integration in Notion.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Client } from "@notionhq/client";

const token = process.env.NOTION_TOKEN;
if (!token) {
  console.error(
    "[mcp-notion] NOTION_TOKEN environment variable is required.\n" +
      "  Create an internal integration at https://www.notion.so/my-integrations\n" +
      "  Then share the pages/databases you want exposed with that integration."
  );
  process.exit(1);
}

const notion = new Client({ auth: token });

const server = new McpServer({
  name: "mcp-notion",
  version: "0.1.0",
});

// ─── helpers ──────────────────────────────────────────────────────────────

const json = (obj) => ({
  content: [{ type: "text", text: JSON.stringify(obj, null, 2) }],
});

const text = (str) => ({ content: [{ type: "text", text: str }] });

// Flatten Notion rich_text array into plain markdown (with basic annotations).
function richTextToMarkdown(rt) {
  if (!Array.isArray(rt)) return "";
  return rt
    .map((node) => {
      let s = node.plain_text ?? "";
      const a = node.annotations || {};
      if (a.code) s = `\`${s}\``;
      if (a.bold) s = `**${s}**`;
      if (a.italic) s = `*${s}*`;
      if (a.strikethrough) s = `~~${s}~~`;
      if (node.href) s = `[${s}](${node.href})`;
      return s;
    })
    .join("");
}

// Convert a single block to markdown lines (with indent prefix for nesting).
function blockToMarkdown(block, indent = "") {
  const t = block.type;
  const data = block[t] || {};
  const rt = (data.rich_text && richTextToMarkdown(data.rich_text)) || "";

  switch (t) {
    case "paragraph":
      return rt ? `${indent}${rt}` : "";
    case "heading_1":
      return `${indent}# ${rt}`;
    case "heading_2":
      return `${indent}## ${rt}`;
    case "heading_3":
      return `${indent}### ${rt}`;
    case "bulleted_list_item":
      return `${indent}- ${rt}`;
    case "numbered_list_item":
      return `${indent}1. ${rt}`;
    case "to_do":
      return `${indent}- [${data.checked ? "x" : " "}] ${rt}`;
    case "quote":
      return `${indent}> ${rt}`;
    case "callout":
      return `${indent}> ${data.icon?.emoji || "💡"} ${rt}`;
    case "code":
      return `${indent}\`\`\`${data.language || ""}\n${indent}${rt}\n${indent}\`\`\``;
    case "divider":
      return `${indent}---`;
    case "child_page":
      return `${indent}📄 **${data.title || "(untitled child page)"}** (page id: ${block.id})`;
    case "child_database":
      return `${indent}🗄️ **${data.title || "(untitled child database)"}** (database id: ${block.id})`;
    case "image": {
      const url = data.file?.url || data.external?.url || "";
      const caption = richTextToMarkdown(data.caption) || "image";
      return `${indent}![${caption}](${url})`;
    }
    case "bookmark":
    case "embed":
    case "link_preview":
      return `${indent}[link](${data.url || ""})`;
    case "table_of_contents":
      return `${indent}_(table of contents)_`;
    case "table":
    case "table_row":
      return ""; // Tables handled separately if needed
    default:
      return rt ? `${indent}${rt}` : `${indent}_(${t} block — not rendered)_`;
  }
}

// Recursively fetch all blocks under a parent (page or block) as markdown.
async function blocksToMarkdown(parentId, indent = "") {
  const lines = [];
  let cursor;
  do {
    const res = await notion.blocks.children.list({
      block_id: parentId,
      start_cursor: cursor,
      page_size: 100,
    });
    for (const block of res.results) {
      const line = blockToMarkdown(block, indent);
      if (line !== "") lines.push(line);
      if (block.has_children) {
        const childLines = await blocksToMarkdown(block.id, indent + "  ");
        if (childLines) lines.push(childLines);
      }
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return lines.join("\n");
}

// Extract a human-readable title from a page.
function pageTitle(page) {
  const props = page.properties || {};
  for (const value of Object.values(props)) {
    if (value.type === "title") {
      return richTextToMarkdown(value.title) || "(untitled)";
    }
  }
  return "(untitled)";
}

// Convert page properties to a frontmatter-style dict.
function propertiesSummary(properties) {
  const out = {};
  for (const [name, val] of Object.entries(properties || {})) {
    switch (val.type) {
      case "title":
        out[name] = richTextToMarkdown(val.title);
        break;
      case "rich_text":
        out[name] = richTextToMarkdown(val.rich_text);
        break;
      case "number":
        out[name] = val.number;
        break;
      case "select":
        out[name] = val.select?.name ?? null;
        break;
      case "multi_select":
        out[name] = (val.multi_select || []).map((s) => s.name);
        break;
      case "status":
        out[name] = val.status?.name ?? null;
        break;
      case "date":
        out[name] = val.date
          ? { start: val.date.start, end: val.date.end }
          : null;
        break;
      case "checkbox":
        out[name] = val.checkbox;
        break;
      case "url":
        out[name] = val.url;
        break;
      case "email":
        out[name] = val.email;
        break;
      case "phone_number":
        out[name] = val.phone_number;
        break;
      case "people":
        out[name] = (val.people || []).map((p) => p.name || p.id);
        break;
      case "files":
        out[name] = (val.files || []).map(
          (f) => f.file?.url || f.external?.url
        );
        break;
      case "relation":
        out[name] = (val.relation || []).map((r) => r.id);
        break;
      case "formula":
        out[name] =
          val.formula?.[val.formula.type] ?? null;
        break;
      case "rollup":
        out[name] =
          val.rollup?.[val.rollup.type] ?? null;
        break;
      case "created_time":
      case "last_edited_time":
        out[name] = val[val.type];
        break;
      case "created_by":
      case "last_edited_by":
        out[name] = val[val.type]?.name || val[val.type]?.id;
        break;
      default:
        out[name] = `[unsupported: ${val.type}]`;
    }
  }
  return out;
}

// ─── tool: search_workspace ──────────────────────────────────────────────

server.tool(
  "search_workspace",
  "Full-text search across all pages and databases the integration has access to. Returns a flat list with title, id, type, and last-edited time.",
  {
    query: z.string().describe("Search text. Empty string returns recent items."),
    filter: z
      .enum(["page", "database", "all"])
      .default("all")
      .describe("Filter by object type."),
    page_size: z.number().int().positive().max(100).default(25),
  },
  async ({ query, filter, page_size }) => {
    const params = { query, page_size };
    if (filter !== "all") {
      params.filter = { property: "object", value: filter };
    }
    const res = await notion.search(params);
    const out = res.results.map((r) => ({
      id: r.id,
      type: r.object,
      title:
        r.object === "page"
          ? pageTitle(r)
          : richTextToMarkdown(r.title) || "(untitled)",
      url: r.url,
      created_time: r.created_time,
      last_edited_time: r.last_edited_time,
      parent_type: r.parent?.type,
    }));
    return json({
      count: out.length,
      has_more: res.has_more,
      results: out,
    });
  }
);

// ─── tool: get_page ──────────────────────────────────────────────────────

server.tool(
  "get_page",
  "Fetch a page's properties and all of its content as clean markdown. Walks the full block tree, so this can be slow for very long pages.",
  {
    page_id: z.string().describe("Notion page ID (with or without dashes)."),
  },
  async ({ page_id }) => {
    const page = await notion.pages.retrieve({ page_id });
    if (!page || page.object !== "page") {
      return json({ error: `Not a page: ${page_id}` });
    }
    const title = pageTitle(page);
    const props = propertiesSummary(page.properties);
    const body = await blocksToMarkdown(page.id);

    const frontmatter = [
      "---",
      `id: ${page.id}`,
      `title: ${JSON.stringify(title)}`,
      `url: ${page.url}`,
      `created_time: ${page.created_time}`,
      `last_edited_time: ${page.last_edited_time}`,
      `properties: ${JSON.stringify(props)}`,
      "---",
      "",
    ].join("\n");

    return text(frontmatter + `# ${title}\n\n` + body);
  }
);

// ─── tool: list_databases ────────────────────────────────────────────────

server.tool(
  "list_databases",
  "List all databases visible to the integration.",
  {
    page_size: z.number().int().positive().max(100).default(25),
  },
  async ({ page_size }) => {
    const res = await notion.search({
      filter: { property: "object", value: "database" },
      page_size,
    });
    const out = res.results.map((db) => ({
      id: db.id,
      title: richTextToMarkdown(db.title) || "(untitled)",
      url: db.url,
      created_time: db.created_time,
      last_edited_time: db.last_edited_time,
      properties: Object.fromEntries(
        Object.entries(db.properties || {}).map(([k, v]) => [k, v.type])
      ),
    }));
    return json({ count: out.length, has_more: res.has_more, databases: out });
  }
);

// ─── tool: query_database ────────────────────────────────────────────────

server.tool(
  "query_database",
  "Query a database with Notion filter/sort syntax. Returns rows with id, title, url, last_edited_time, and a property summary. Pass filter/sorts as raw Notion API objects (see https://developers.notion.com/reference/post-database-query).",
  {
    database_id: z.string(),
    filter: z
      .any()
      .optional()
      .describe(
        "Notion filter object. Example: {\"property\":\"Status\",\"status\":{\"equals\":\"Done\"}}"
      ),
    sorts: z.array(z.any()).optional(),
    page_size: z.number().int().positive().max(100).default(25),
    start_cursor: z.string().optional(),
  },
  async ({ database_id, filter, sorts, page_size, start_cursor }) => {
    const params = { database_id, page_size };
    if (filter) params.filter = filter;
    if (sorts) params.sorts = sorts;
    if (start_cursor) params.start_cursor = start_cursor;
    const res = await notion.databases.query(params);
    const rows = res.results.map((p) => ({
      id: p.id,
      title: pageTitle(p),
      url: p.url,
      last_edited_time: p.last_edited_time,
      properties: propertiesSummary(p.properties),
    }));
    return json({
      count: rows.length,
      has_more: res.has_more,
      next_cursor: res.next_cursor,
      rows,
    });
  }
);

// ─── tool: recent_changes ────────────────────────────────────────────────

server.tool(
  "recent_changes",
  "List pages edited in the last N days, newest first. Useful for daily/weekly digests of workspace activity.",
  {
    days: z.number().int().positive().max(365).default(7),
    page_size: z.number().int().positive().max(100).default(25),
  },
  async ({ days, page_size }) => {
    const cutoffMs = Date.now() - days * 86400 * 1000;
    const res = await notion.search({
      filter: { property: "object", value: "page" },
      sort: { direction: "descending", timestamp: "last_edited_time" },
      page_size: Math.min(page_size * 2, 100),
    });
    const filtered = res.results
      .filter(
        (p) => new Date(p.last_edited_time).getTime() >= cutoffMs
      )
      .slice(0, page_size)
      .map((p) => ({
        id: p.id,
        title: pageTitle(p),
        url: p.url,
        last_edited_time: p.last_edited_time,
        parent_type: p.parent?.type,
      }));
    return json({
      count: filtered.length,
      since_days: days,
      pages: filtered,
    });
  }
);

// ─── start ────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[mcp-notion] connected via stdio");
