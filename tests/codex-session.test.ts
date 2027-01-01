import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import {
  codexIdFromPath, findLocalRollout, parseRemoteCodexProbe, parseRolloutMeta, pickCodexSession, rolloutDateDir,
} from "../src/codex-session";
import { renderTranscriptMarkdown } from "../src/thread-archive";

const ID = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const FILE = `rollout-2027-01-01T20-30-05-${ID}.jsonl`;
const meta = (id: string, cwd: string, ts: string) =>
  JSON.stringify({ timestamp: ts, type: "session_meta", payload: { id, timestamp: ts, cwd, originator: "codex_cli_rs" } });

describe("codex session ids", () => {
  it("reads the id and date folder from a rollout file name", () => {
    expect(codexIdFromPath(`/root/.codex/sessions/2027/01/01/${FILE}`)).toBe(ID);
    expect(codexIdFromPath("/root/.codex/config.toml")).toBeNull();
    expect(rolloutDateDir(FILE)).toBe(path.join("2027", "01", "01"));
  });

  it("parses session_meta and the older flat first line", () => {
    expect(parseRolloutMeta(meta(ID, "/root/Lodestone", "2027-01-01T20:30:05.000Z")))
      .toEqual({ id: ID, cwd: "/root/Lodestone", startedAt: Date.parse("2027-01-01T20:30:05.000Z") });
    expect(parseRolloutMeta(JSON.stringify({ id: ID, timestamp: "2027-01-01T20:30:05Z" }))?.id).toBe(ID);
    expect(parseRolloutMeta("not json")).toBeNull();
  });

  it("falls back to the newest conversation started here after launch that no other tab owns", () => {
    const launched = Date.parse("2027-01-01T20:30:00Z");
    const metas = [
      { id: "old", cwd: "/v", startedAt: launched - 3_600_000 },
      { id: "other-dir", cwd: "/elsewhere", startedAt: launched + 5000 },
      { id: "mine", cwd: "/v/", startedAt: launched + 4000 },
      { id: "taken", cwd: "/v", startedAt: launched + 9000 },
    ];
    expect(pickCodexSession(metas, "/v", launched, new Set(["taken"]))).toBe("mine");
    expect(pickCodexSession(metas, "/v", launched, new Set(["taken", "mine"]))).toBeNull();
  });

  it("prefers the file the remote process has open, else the metas (with ~ expanded)", () => {
    expect(parseRemoteCodexProbe(`FD /root/.codex/sessions/2027/01/01/${FILE}\n`, "~/Lodestone", 0, new Set())).toBe(ID);
    const out = `HOME=/root\n\x1e${meta(ID, "/root/Lodestone", new Date().toISOString())}\n`;
    expect(parseRemoteCodexProbe(out, "~/Lodestone", Date.now() - 1000, new Set())).toBe(ID);
    expect(parseRemoteCodexProbe(out, "/root/Talus", Date.now() - 1000, new Set())).toBeNull();
  });

  it("finds a local rollout by id", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codex-"));
    mkdirSync(path.join(dir, "2027", "01", "01"), { recursive: true });
    writeFileSync(path.join(dir, "2027", "01", "01", FILE), meta(ID, "/v", "2027-01-01T20:30:05Z") + "\n");
    expect(await findLocalRollout(ID, dir)).toBe(path.join(dir, "2027", "01", "01", FILE));
    expect(await findLocalRollout("0000", dir)).toBeNull();
  });
});

describe("codex transcripts", () => {
  it("renders user and Codex turns, skipping Codex's own setup messages", () => {
    const line = (role: string, text: string) => JSON.stringify({
      type: "response_item", payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] },
    });
    const md = renderTranscriptMarkdown([
      meta(ID, "/v", "2027-01-01T20:30:05Z"),
      line("user", "<environment_context>\n  <cwd>/v</cwd>\n</environment_context>"),
      line("user", "what's on today?"),
      line("assistant", "Two meetings."),
    ].join("\n"), "Codex 1");
    expect(md).toBe("# Codex 1\n\n## 👤 User\n\nwhat's on today?\n\n## ◆ Codex\n\nTwo meetings.\n");
  });
});
