export const STATES = Object.freeze({
  IDLE: "IDLE",
  LISTENING: "LISTENING",
  PARSING: "PARSING",
  CAPTURING: "CAPTURING",
  GATING: "GATING",
  CONFIRM: "CONFIRM",
  SPEAKING: "SPEAKING"
});

const allowedTransitions = {
  IDLE: ["LISTENING", "SPEAKING", "PARSING"],
  LISTENING: ["PARSING", "IDLE", "SPEAKING"],
  PARSING: ["SPEAKING", "CAPTURING", "LISTENING", "IDLE"],
  CAPTURING: ["GATING", "SPEAKING", "IDLE"],
  GATING: ["SPEAKING", "IDLE", "CONFIRM"],
  CONFIRM: ["IDLE"],
  SPEAKING: ["IDLE", "LISTENING", "CAPTURING"]
};

let currentState = STATES.IDLE;
const listeners = [];

export function getState() {
  return currentState;
}

export function transition(to, reason) {
  if (to !== STATES.IDLE && !allowedTransitions[currentState].includes(to)) {
    console.warn(`Refused state transition from ${currentState} to ${to}.`);
    return;
  }

  const oldState = currentState;
  currentState = to;
  for (const fn of listeners) {
    fn(currentState, oldState, reason);
  }
}

export function onStateChange(fn) {
  listeners.push(fn);
}
