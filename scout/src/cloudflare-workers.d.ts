// Minimal types for the runtime module (the project doesn't pull in
// @cloudflare/workers-types).
declare module "cloudflare:workers" {
  export abstract class WorkerEntrypoint<Env = unknown> {
    protected env: Env;
    protected ctx: unknown;
    constructor(ctx: unknown, env: Env);
  }

  export interface WorkflowEvent<T> {
    payload: Readonly<T>;
    timestamp: Date;
    instanceId: string;
  }

  type Duration = number | `${number} ${"second" | "seconds" | "minute" | "minutes" | "hour" | "hours" | "day" | "days"}`;
  export interface WorkflowStepConfig {
    retries?: { limit: number; delay: Duration; backoff?: "constant" | "linear" | "exponential" };
    timeout?: Duration;
  }
  type Serializable = string | number | boolean | null | undefined | void | Serializable[] | { [key: string]: Serializable } | object;
  export interface WorkflowStep {
    do<T extends Serializable>(name: string, callback: () => Promise<T>): Promise<T>;
    do<T extends Serializable>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>;
    sleep(name: string, duration: Duration): Promise<void>;
  }

  export abstract class WorkflowEntrypoint<Env = unknown, T = unknown> {
    protected env: Env;
    protected ctx: unknown;
    constructor(ctx: unknown, env: Env);
    abstract run(event: WorkflowEvent<T>, step: WorkflowStep): Promise<unknown>;
  }
}
