// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// A small, stateless A2A 1.0 server for one site: a signed Agent Card and a JSON-RPC 2.0
// endpoint. It runs wherever the standard Request and Response exist (a Cloudflare
// Worker, Node 22 or newer, a browser service worker) and has no dependencies, so it needs
// no SDK, no `jose`, no Buffer and no bundler.
//
// What it implements: the JSON-RPC binding only, A2A 1.0, SendMessage (each skill runs
// once and the Task comes back final), and GetTask, ListTasks and CancelTask, which find
// nothing because no task is kept. Streaming, push notifications and the extended card are
// declared unsupported, and their methods return the errors the specification names.
//
// A skill is {id, name, description, inputSchema, run(input, context), validate(input)}:
// the caller decides what a skill does and how its input is checked.
import { A2aJws } from "./a2a-jws.js";

export { A2aJws };

/**
 * Constants of the A2A 1.0 JSON-RPC binding.
 */
export class A2a {
  /** The protocol version this server speaks, as the A2A-Version header names it. */
  static VERSION = "1.0";

  /** The paths a site serves. */
  static PATHS = {rpc: "/a2a", card: "/.well-known/agent-card.json", jwks: "/.well-known/jwks.json"};

  /** The largest request body read, in bytes. */
  static MAX_BODY_BYTES = 16 * 1024;

  /** JSON-RPC and A2A error codes, with the reason A2A names each by. */
  static ERRORS = {
    ParseError: {code: -32700, reason: "PARSE_ERROR"},
    InvalidRequest: {code: -32600, reason: "INVALID_REQUEST"},
    MethodNotFound: {code: -32601, reason: "METHOD_NOT_FOUND"},
    InvalidParams: {code: -32602, reason: "INVALID_PARAMS"},
    InternalError: {code: -32603, reason: "INTERNAL_ERROR"},
    TaskNotFoundError: {code: -32001, reason: "TASK_NOT_FOUND"},
    TaskNotCancelableError: {code: -32002, reason: "TASK_NOT_CANCELABLE"},
    PushNotificationNotSupportedError: {code: -32003, reason: "PUSH_NOTIFICATION_NOT_SUPPORTED"},
    UnsupportedOperationError: {code: -32004, reason: "UNSUPPORTED_OPERATION"},
    ContentTypeNotSupportedError: {code: -32005, reason: "CONTENT_TYPE_NOT_SUPPORTED"},
    InvalidAgentResponseError: {code: -32006, reason: "INVALID_AGENT_RESPONSE"},
    ExtendedAgentCardNotConfiguredError: {code: -32007, reason: "EXTENDED_AGENT_CARD_NOT_CONFIGURED"},
    ExtensionSupportRequiredError: {code: -32008, reason: "EXTENSION_SUPPORT_REQUIRED"},
    VersionNotSupportedError: {code: -32009, reason: "VERSION_NOT_SUPPORTED"},
  };

  /** Task states, as A2A 1.0 names them in JSON. */
  static STATES = {
    completed: "TASK_STATE_COMPLETED",
    failed: "TASK_STATE_FAILED",
    rejected: "TASK_STATE_REJECTED",
    canceled: "TASK_STATE_CANCELED",
  };

  /** Headers on a JSON-RPC response. The endpoint holds only public data. */
  static CORS_RPC = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, A2A-Version, A2A-Extensions",
    "Access-Control-Max-Age": "86400",
  };

  /** Headers on the card and the key set. */
  static CORS_CARD = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, A2A-Version, A2A-Extensions",
    "Access-Control-Max-Age": "86400",
  };
}

/**
 * An error to send as a JSON-RPC error object.
 */
export class A2aError extends Error {
  /**
   * :param name: A key of A2a.ERRORS, such as "TaskNotFoundError".
   * :param message: What to tell the caller.
   * :param metadata: Extra detail for the error's ErrorInfo.
   */
  constructor(name, message, metadata = {}) {
    super(message);
    this.name = name;
    this.metadata = metadata;
  }
}

/**
 * The A2A server of one site.
 */
export class A2aServer {
  /**
   * :param site: {name, description, version, organization, url, documentationUrl, skills}.
   */
  constructor(site) {
    this.site = site;
    this.skills = new Map(site.skills.map((skill) => [skill.id, skill]));
  }

  /**
   * Say whether a path belongs to the A2A server.
   *
   * :param pathname: A URL path.
   * :return: True for the endpoint, the card and the key set.
   */
  static handles(pathname) {
    return Object.values(A2a.PATHS).includes(pathname);
  }

  /**
   * Build the unsigned Agent Card for the origin the request came to.
   *
   * :param origin: The site's origin, such as "https://heatwright.example".
   * :return: The card, as A2A 1.0 JSON.
   */
  card(origin) {
    const {name, description, version, organization, url, documentationUrl} = this.site;
    return {
      name,
      description,
      supportedInterfaces: [{url: `${origin}${A2a.PATHS.rpc}`, protocolBinding: "JSONRPC", protocolVersion: A2a.VERSION}],
      provider: {organization, url},
      version,
      documentationUrl,
      capabilities: {streaming: false, pushNotifications: false, extendedAgentCard: false},
      defaultInputModes: ["application/json"],
      defaultOutputModes: ["application/json"],
      skills: [...this.skills.values()].map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        tags: skill.tags || ["read-only", "public-data"],
        examples: skill.examples || [],
        inputModes: ["application/json"],
        outputModes: ["application/json"],
        "x-inputSchema": skill.inputSchema,
      })),
    };
  }

  /**
   * Answer one HTTP request.
   *
   * :param request: A standard Request.
   * :param key: The signing key, {privateKey, jwk, kid}, from A2aJws.
   * :return: A standard Response. Failures become JSON-RPC errors, never a throw.
   */
  async handle(request, key) {
    const url = new URL(request.url);
    if (url.pathname === A2a.PATHS.rpc) {
      return this.rpc(request);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: A2a.CORS_CARD});
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return A2aServer.json(405, {error: "Use GET."}, {...A2a.CORS_CARD, Allow: "GET, HEAD, OPTIONS"});
    }
    const headers = {...A2a.CORS_CARD, "Cache-Control": "public, max-age=300"};
    if (url.pathname === A2a.PATHS.jwks) {
      return A2aServer.json(200, {keys: [{...key.jwk, kid: key.kid, alg: "ES256", use: "sig"}]}, headers);
    }
    const signed = await A2aJws.signCard(this.card(url.origin), key, `${url.origin}${A2a.PATHS.jwks}`);
    return A2aServer.json(200, signed, headers);
  }

  /**
   * Answer a request to the JSON-RPC endpoint.
   *
   * :param request: A standard Request.
   * :return: A standard Response.
   */
  async rpc(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: A2a.CORS_RPC});
    }
    if (request.method !== "POST") {
      return A2aServer.json(405, A2aServer.failure(null, new A2aError("InvalidRequest", "Use POST with a JSON-RPC 2.0 message.")), {...A2a.CORS_RPC, Allow: "POST, OPTIONS"});
    }
    let id = null;
    try {
      const version = request.headers.get("A2A-Version");
      if (version !== A2a.VERSION) {
        throw new A2aError("VersionNotSupportedError", `This server speaks A2A ${A2a.VERSION} only. Send the header A2A-Version: ${A2a.VERSION}.`, {requested: version ?? "none", supported: A2a.VERSION});
      }
      const declared = Number(request.headers.get("Content-Length") || 0);
      if (declared > A2a.MAX_BODY_BYTES) {
        throw new A2aError("InvalidRequest", "The request is too large.");
      }
      const text = await request.text();
      if (text.length > A2a.MAX_BODY_BYTES) {
        throw new A2aError("InvalidRequest", "The request is too large.");
      }
      let message;
      try {
        message = JSON.parse(text);
      } catch (error) {
        throw new A2aError("ParseError", "The body is not valid JSON.");
      }
      if (message === null || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
        throw new A2aError("InvalidRequest", "Send one JSON-RPC 2.0 request with a method.");
      }
      id = message.id ?? null;
      const result = await this.dispatch(message.method, message.params ?? {}, new URL(request.url).origin);
      return A2aServer.json(200, {jsonrpc: "2.0", id, result}, A2a.CORS_RPC);
    } catch (error) {
      const known = error instanceof A2aError ? error : new A2aError("InternalError", "The server could not answer this request.");
      return A2aServer.json(200, A2aServer.failure(id, known), A2a.CORS_RPC);
    }
  }

  /**
   * Run one JSON-RPC method.
   *
   * :param method: The method name.
   * :param params: Its parameters.
   * :param origin: The site's origin.
   * :return: The result object.
   * :raises A2aError: For any failure the specification names.
   */
  async dispatch(method, params, origin) {
    switch (method) {
      case "SendMessage":
        return {task: await this.sendMessage(params, origin)};
      case "GetTask":
      case "CancelTask":
        throw new A2aError("TaskNotFoundError", "No task is kept here, so there is nothing to find or cancel: every task is final when it is returned.", {taskId: String(params?.id ?? "")});
      case "ListTasks":
        return {tasks: [], nextPageToken: "", pageSize: 0, totalSize: 0};
      case "SendStreamingMessage":
      case "SubscribeToTask":
        throw new A2aError("UnsupportedOperationError", "Streaming is not supported: this server answers each message with one final task.");
      case "GetExtendedAgentCard":
        throw new A2aError("ExtendedAgentCardNotConfiguredError", "This server has no extended Agent Card.");
      case "CreateTaskPushNotificationConfig":
      case "GetTaskPushNotificationConfig":
      case "ListTaskPushNotificationConfigs":
      case "DeleteTaskPushNotificationConfig":
        throw new A2aError("PushNotificationNotSupportedError", "Push notifications are not supported.");
      default:
        throw new A2aError("MethodNotFound", `This server does not support "${method}".`);
    }
  }

  /**
   * Run the skill a message asks for, once, and describe the outcome as a final Task.
   * Nothing is kept.
   *
   * :param params: {message}. The message holds a data part {skill, input}.
   * :param origin: The site's origin.
   * :return: The Task.
   * :raises A2aError: InvalidParams when the message is not one this server can read.
   */
  async sendMessage(params, origin) {
    const message = params?.message;
    if (!message || message.role !== "ROLE_USER" || !Array.isArray(message.parts) || message.parts.length === 0 || typeof message.messageId !== "string" || message.messageId === "") {
      throw new A2aError("InvalidParams", "Send a message with a messageId, the role ROLE_USER and at least one part.");
    }
    const data = message.parts.map((part) => part?.data).find((value) => value !== undefined);
    if (data === null || typeof data !== "object" || Array.isArray(data) || typeof data.skill !== "string") {
      throw new A2aError("InvalidParams", `Send a data part like {"skill": "<id>", "input": {...}}. Skills: ${[...this.skills.keys()].join(", ")}.`);
    }
    const skill = this.skills.get(data.skill);
    if (!skill) {
      throw new A2aError("InvalidParams", `Unknown skill "${data.skill}". Skills: ${[...this.skills.keys()].join(", ")}.`);
    }
    const input = data.input ?? {};
    const problem = skill.validate ? skill.validate(input) : null;
    if (problem) {
      throw new A2aError("InvalidParams", problem, {skill: skill.id});
    }
    const id = crypto.randomUUID();
    const contextId = typeof message.contextId === "string" && message.contextId !== "" ? message.contextId : crypto.randomUUID();
    const timestamp = new Date().toISOString();
    try {
      const result = await skill.run(input, {origin});
      return {
        id,
        contextId,
        status: {state: A2a.STATES.completed, timestamp},
        artifacts: [{artifactId: `${id}-result`, name: skill.id, parts: [{data: result, mediaType: "application/json"}]}],
        metadata: {skill: skill.id},
      };
    } catch (error) {
      return {
        id,
        contextId,
        status: {state: A2a.STATES.failed, timestamp, message: {messageId: `${id}-error`, role: "ROLE_AGENT", parts: [{text: `The skill "${skill.id}" failed.`}]}},
        metadata: {skill: skill.id},
      };
    }
  }

  /**
   * A JSON-RPC error response body.
   *
   * :param id: The request id, or null.
   * :param error: An A2aError.
   * :return: The body.
   */
  static failure(id, error) {
    const spec = A2a.ERRORS[error.name] || A2a.ERRORS.InternalError;
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: spec.code,
        message: error.message,
        data: [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: spec.reason, domain: "a2a-protocol.org", metadata: error.metadata || {}}],
      },
    };
  }

  /**
   * A JSON response.
   *
   * :param status: The HTTP status.
   * :param body: The value to serialise.
   * :param headers: Extra headers.
   * :return: The Response.
   */
  static json(status, body, headers = {}) {
    return new Response(JSON.stringify(body), {status, headers: {"Content-Type": "application/json", ...headers}});
  }
}
