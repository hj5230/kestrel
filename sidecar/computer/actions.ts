// Maps Kestrel's unified computer_act parameters to exact Cua Driver (`cua-driver`) tool names and payloads.

export interface ComputerActParams {
  action:
    | "click"
    | "double_click"
    | "right_click"
    | "drag"
    | "scroll"
    | "type_text"
    | "set_value"
    | "press_key"
    | "hotkey"
    | "invoke_menu"
    | "launch_app"
    | "bring_to_front"
    | "set_window_frame"
    | "wait";
  pid?: number;
  window_id?: number;
  element_index?: number;
  element_token?: string;
  snapshot_id?: string;
  x?: number;
  y?: number;
  from_zoom?: boolean;
  from_x?: number;
  from_y?: number;
  to_x?: number;
  to_y?: number;
  text?: string;
  key?: string;
  keys?: string[];
  modifiers?: string[];
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  menu_path?: string[];
  bundle_id?: string;
  app_name?: string;
  urls?: string[];
  width?: number;
  height?: number;
  scope?: "window" | "desktop";
  delivery_mode?: "background" | "foreground";
  ms?: number;
}

export function compactObj(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function requireField<T>(val: T | undefined, name: string, action: string): T {
  if (val === undefined || val === null || val === "") {
    throw new Error(`computer_act action "${action}" requires "${name}".`);
  }
  return val;
}

export function mapComputerAction(params: ComputerActParams): { tool: string; args: Record<string, unknown> } {
  const a = params.action;
  const target = {
    pid: params.pid,
    window_id: params.window_id,
    element_index: params.element_index,
    element_token: params.element_token,
    snapshot_id: params.snapshot_id,
  };

  switch (a) {
    case "click":
      return {
        tool: "click",
        args: compactObj({ ...target, x: params.x, y: params.y, from_zoom: params.from_zoom, scope: params.scope, modifier: params.modifiers, delivery_mode: params.delivery_mode }),
      };
    case "double_click":
      requireField(params.pid, "pid", a);
      return { tool: "double_click", args: compactObj({ ...target, x: params.x, y: params.y, delivery_mode: params.delivery_mode }) };
    case "right_click":
      requireField(params.pid, "pid", a);
      return { tool: "right_click", args: compactObj({ ...target, x: params.x, y: params.y, modifier: params.modifiers, delivery_mode: params.delivery_mode }) };
    case "drag":
      return {
        tool: "drag",
        args: compactObj({
          pid: params.pid,
          window_id: params.window_id,
          from_x: requireField(params.from_x, "from_x", a),
          from_y: requireField(params.from_y, "from_y", a),
          to_x: requireField(params.to_x, "to_x", a),
          to_y: requireField(params.to_y, "to_y", a),
          from_zoom: params.from_zoom,
          scope: params.scope,
          modifier: params.modifiers,
          delivery_mode: params.delivery_mode,
        }),
      };
    case "scroll":
      return {
        tool: "scroll",
        args: compactObj({
          ...target,
          direction: requireField(params.direction, "direction", a),
          amount: params.amount,
          x: params.x,
          y: params.y,
          scope: params.scope,
          delivery_mode: params.delivery_mode,
        }),
      };
    case "type_text":
      return {
        tool: "type_text",
        args: compactObj({ ...target, text: requireField(params.text, "text", a), x: params.x, y: params.y, scope: params.scope, delivery_mode: params.delivery_mode }),
      };
    case "set_value":
      return {
        tool: "set_value",
        args: compactObj({ ...target, pid: requireField(params.pid, "pid", a), value: requireField(params.text, "text", a) }),
      };
    case "press_key":
      return {
        tool: "press_key",
        args: compactObj({ ...target, key: requireField(params.key, "key", a), modifiers: params.modifiers, x: params.x, y: params.y, scope: params.scope, delivery_mode: params.delivery_mode }),
      };
    case "hotkey":
      return {
        tool: "hotkey",
        args: compactObj({ ...target, keys: requireField(params.keys, "keys", a), x: params.x, y: params.y, scope: params.scope, delivery_mode: params.delivery_mode }),
      };
    case "invoke_menu":
      return {
        tool: "invoke_menu",
        args: { pid: requireField(params.pid, "pid", a), window_id: requireField(params.window_id, "window_id", a), path: requireField(params.menu_path, "menu_path", a) },
      };
    case "launch_app":
      if (!params.bundle_id && !params.app_name) {
        throw new Error('computer_act action "launch_app" requires "bundle_id" or "app_name".');
      }
      return { tool: "launch_app", args: compactObj({ bundle_id: params.bundle_id, name: params.app_name, urls: params.urls }) };
    case "bring_to_front":
      return { tool: "bring_to_front", args: compactObj({ pid: requireField(params.pid, "pid", a), window_id: params.window_id }) };
    case "set_window_frame":
      return {
        tool: "set_window_frame",
        args: {
          pid: requireField(params.pid, "pid", a),
          window_id: requireField(params.window_id, "window_id", a),
          x: requireField(params.x, "x", a),
          y: requireField(params.y, "y", a),
          width: requireField(params.width, "width", a),
          height: requireField(params.height, "height", a),
        },
      };
    default:
      throw new Error(`Unsupported computer_act action: ${String(a)}`);
  }
}
