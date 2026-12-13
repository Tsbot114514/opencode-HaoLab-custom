import { File } from "@/file"
import { Ripgrep } from "@/file/ripgrep"
import { LSP } from "@/lsp/lsp"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import {
  WorkspaceRoutingMiddleware,
  WorkspaceRoutingQuery,
  WorkspaceRoutingQueryFields,
} from "../middleware/workspace-routing"
import { described } from "./metadata"
import { ApiNotFoundError, ConflictError, ForbiddenError, InvalidRequestError } from "../errors"

const binary = Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array())
const transfer = { directory: Schema.NonEmptyString, path: Schema.NonEmptyString }

export const FileQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  path: Schema.String,
})

export const FileWritePayload = Schema.Struct({
  path: Schema.String,
  content: Schema.String,
  expectedRevision: Schema.String,
})

export const FindTextQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  pattern: Schema.String,
})

export const FindFileQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  query: Schema.String,
  dirs: Schema.optional(Schema.Literals(["true", "false"])),
  type: Schema.optional(Schema.Literals(["file", "directory"])),
  limit: Schema.optional(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(200)),
  ),
})

export const FindSymbolQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  query: Schema.String,
})

export const FilePaths = {
  findText: "/find",
  findFile: "/find/file",
  findSymbol: "/find/symbol",
  list: "/file",
  content: "/file/content",
  transfer: "/file/transfer",
  editable: "/file/editable",
  status: "/file/status",
} as const

export const FileApi = HttpApi.make("file")
  .add(
    HttpApiGroup.make("file")
      .add(
        HttpApiEndpoint.get("findText", FilePaths.findText, {
          query: FindTextQuery,
          success: described(Schema.Array(Ripgrep.SearchMatch), "Matches"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "find.text",
            summary: "Find text",
            description: "Search for text patterns across files in the project using ripgrep.",
          }),
        ),
        HttpApiEndpoint.get("findFile", FilePaths.findFile, {
          query: FindFileQuery,
          success: described(Schema.Array(Schema.String), "File paths"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "find.files",
            summary: "Find files",
            description: "Search for files or directories by name or pattern in the project directory.",
          }),
        ),
        HttpApiEndpoint.get("findSymbol", FilePaths.findSymbol, {
          query: FindSymbolQuery,
          success: described(Schema.Array(LSP.Symbol), "Symbols"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "find.symbols",
            summary: "Find symbols",
            description: "Search for workspace symbols like functions, classes, and variables using LSP.",
          }),
        ),
        HttpApiEndpoint.get("list", FilePaths.list, {
          query: FileQuery,
          success: described(Schema.Array(File.Node), "Files and directories"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "file.list",
            summary: "List files",
            description: "List files and directories in a specified path.",
          }),
        ),
        HttpApiEndpoint.put("upload", FilePaths.transfer, {
          query: Schema.Struct({ ...transfer, size: Schema.NumberFromString }),
          payload: binary,
          success: HttpApiSchema.NoContent,
          error: [ForbiddenError, InvalidRequestError, ConflictError],
        }).annotateMerge(
          OpenApi.annotations({ identifier: "file.upload", summary: "Create a project file (16 MiB max)" }),
        ),
        HttpApiEndpoint.get("download", FilePaths.transfer, {
          query: Schema.Struct(transfer),
          success: binary,
          error: [ForbiddenError, InvalidRequestError],
        }).annotateMerge(
          OpenApi.annotations({ identifier: "file.download", summary: "Download a project file (16 MiB max)" }),
        ),
        HttpApiEndpoint.get("content", FilePaths.content, {
          query: FileQuery,
          error: ApiNotFoundError,
          success: described(File.Content, "File content"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "file.read",
            summary: "Read file",
            description: "Read the content of a specified file.",
          }),
        ),
        HttpApiEndpoint.get("editable", FilePaths.editable, {
          query: FileQuery,
          success: described(File.Editable, "Editable file content"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "file.editable",
            summary: "Read editable file",
            description: "Read exact text content and its current revision.",
          }),
        ),
        HttpApiEndpoint.put("write", FilePaths.editable, {
          query: WorkspaceRoutingQuery,
          payload: FileWritePayload,
          success: described(File.Editable, "Saved file content"),
          error: ConflictError,
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "file.write",
            summary: "Write editable file",
            description: "Save text content if its expected revision is still current.",
          }),
        ),
        HttpApiEndpoint.get("status", FilePaths.status, {
          query: WorkspaceRoutingQuery,
          success: described(Schema.Array(File.Info), "File status"),
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "file.status",
            summary: "Get file status",
            description: "Get the git status of all files in the project.",
          }),
        ),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "file",
          description: "Experimental HttpApi file routes.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "opencode experimental HttpApi",
      version: "0.0.1",
      description: "Experimental HttpApi surface for selected instance routes.",
    }),
  )
