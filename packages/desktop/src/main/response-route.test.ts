import { expect, test } from "bun:test"
import { responseRoute } from "../response-route"

test("memory diagnostics use fixed names only", () => {
  expect(responseRoute("http://localhost/session/ses_private/message?directory=secret")).toBe("message")
  expect(responseRoute("http://localhost/vcs/diff?mode=git")).toBe("/vcs/diff")
  expect(responseRoute("http://localhost/session/private/transcript/changes")).toBe("transcript/changes")
  expect(responseRoute("http://localhost/private/lesson.docx")).toBe("other")
  expect(responseRoute("not a url")).toBe("other")
})
