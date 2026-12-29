/**
 * An error whose message is written for the agent: it says what is wrong with
 * the request or the project and how to fix it. Tools return it as a tool error
 * instead of crashing.
 */
export class UserError extends Error {
  override readonly name = 'UserError';
}
