import { describe, it, expect } from "vitest";
import { buildRemoteListScript, finishList, inFolder, parseClaudeHead, parseCodexHead, parseCodexNames, parseRemoteList, FILE_MARK, NAMES_MARK, DIR_MARK } from "../src/outside-sessions";

const CID = "01a2d1ed-2bc4-70f2-ac59-35d269d83995";
const rollout = (cwd: string, id = CID) => [
  JSON.stringify({ type: "session_meta", payload: { id, cwd, timestamp: "2027-01-01T10:00:00Z", base_instructions: "x".repeat(5000) } }),
  JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>cwd</environment_context>" }] } }),
  JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Plan the   garden\nfor spring" }] } }),
].join("\n");

describe("outside sessions", () => {
  it("reads a Codex rollout: id, cwd, first real prompt", () => {
    const s = parseCodexHead(`/h/.codex/sessions/2027/01/01/rollout-2027-01-01T10-00-00-${CID}.jsonl`, rollout("/v"), 5, new Map());
    expect(s).toEqual({ agent: "codex", id: CID, title: "Plan the garden for spring", updatedAt: 5, cwd: "/v" });
  });

  it("lists a fork under its own id (from the file name), marked as a fork, beside its parent", () => {
    const FORK = "01a2d1ed-2bc4-70f2-ac59-35d269d83995", PARENT = "01a2cc89-fdaa-7071-a0fd-1839e8f7cc7f";
    const dir = "/h/.codex/sessions/2027/01/01/";
    // Fork file that starts with the parent's history (parent session_meta first).
    const forkHead = rollout("/v", PARENT) + "\n" + JSON.stringify({ type: "session_meta", payload: { id: FORK, cwd: "/v", timestamp: "2027-01-01T11:00:00Z" } });
    const fork = parseCodexHead(`${dir}rollout-2027-01-01T11-00-00-${FORK}.jsonl`, forkHead, 9, new Map());
    expect(fork).toMatchObject({ id: FORK, forkOf: PARENT, cwd: "/v" });
    // Fork whose own meta comes first and names its parent.
    const own = JSON.stringify({ type: "session_meta", payload: { id: FORK, cwd: "/v", forked_from_id: PARENT } }) + "\n" + rollout("/v", PARENT);
    expect(parseCodexHead(`${dir}rollout-x-${FORK}.jsonl`, own, 9, new Map())).toMatchObject({ id: FORK, forkOf: PARENT });
    const parent = parseCodexHead(`${dir}rollout-y-${PARENT}.jsonl`, rollout("/v", PARENT), 5, new Map());
    expect(parent?.forkOf).toBeUndefined();
    expect(finishList([fork!, parent!], "/v", new Set([PARENT])).map((s) => s.id)).toEqual([FORK]);
    expect(finishList([fork!, parent!], "/v", new Set()).map((s) => s.id)).toEqual([FORK, PARENT]);
  });

  it("prefers the Codex thread name, latest entry wins", () => {
    const names = parseCodexNames([
      JSON.stringify({ id: CID, thread_name: "Old" }), "garbage",
      JSON.stringify({ id: CID.toUpperCase(), thread_name: "Synthesize context", updated_at: "x" }),
    ].join("\n"));
    expect(parseCodexHead("f", rollout("/v"), 0, names)?.title).toBe("Synthesize context");
  });

  it("reads a Claude transcript, skipping command/meta lines, and prefers a custom title", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const head = [
      JSON.stringify({ type: "user", isMeta: true, message: { content: "Caveat: ..." } }),
      JSON.stringify({ type: "user", cwd: "/v", message: { content: [{ type: "text", text: "<command-name>/clear</command-name>" }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "Fix the export button" }] } }),
    ].join("\n");
    expect(parseClaudeHead(`/p/${id}.jsonl`, head, 1)).toMatchObject({ agent: "claude", id, title: "Fix the export button", cwd: "/v" });
    const named = head + "\n" + JSON.stringify({ type: "custom-title", customTitle: "Export bug" });
    expect(parseClaudeHead(`/p/${id}.jsonl`, named, 1)?.title).toBe("Export bug");
    expect(parseClaudeHead(`/p/${id}.jsonl`, "", 1)).toBeNull(); // nothing typed yet
    expect(parseClaudeHead("/p/agent-abc.jsonl", head, 1)).toBeNull();
  });

  it("keeps Codex sessions in the folder, drops open ones, newest first", () => {
    const mk = (id: string, cwd: string, t: number) => ({ agent: "codex" as const, id, title: id, updatedAt: t, cwd });
    const out = finishList([mk("a", "/v", 1), mk("b", "/v/sub", 3), mk("c", "/other", 9), mk("d", "/vault2", 9), mk("e", "/v", 5)], "/v", new Set(["e"]));
    expect(out.map((s) => s.id)).toEqual(["b", "a"]);
    expect(inFolder("/v/", "/v")).toBe(true);
  });

  it("parses the remote listing", () => {
    const out = DIR_MARK + "/root/Vault\n" +
      FILE_MARK + `codex\t1767261600\t/root/.codex/sessions/2027/01/01/rollout-x-${CID}.jsonl\n` + rollout("/root/Vault") + "\n" +
      FILE_MARK + `codex\t1767261600\t/root/.codex/sessions/2027/01/01/rollout-y.jsonl\n` + rollout("/root/Other", "22222222-2222-2222-2222-222222222222") + "\n" +
      NAMES_MARK + JSON.stringify({ id: CID, thread_name: "Named" }) + "\n";
    const l = parseRemoteList(out, new Set());
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id: CID, title: "Named", updatedAt: 1767261600000 });
    expect(buildRemoteListScript("~/'Vault'")).toContain("cd ~/'Vault'");
  });
});
