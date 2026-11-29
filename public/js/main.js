import { getState, onStateChange } from "./state.js";
import { loadStrings } from "./output.js";

const status = document.getElementById("status");
const transcript = document.getElementById("transcript");
const typed = document.getElementById("typed");

function showState(state) {
  status.textContent = state;
}

loadStrings();
showState(getState());
onStateChange((newState) => showState(newState));

document.getElementById("send").addEventListener("click", () => {
  transcript.textContent = typed.value;
  typed.value = "";
});

typed.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    document.getElementById("send").click();
  }
});

for (const id of ["wake", "btn-floor", "btn-strip", "btn-repeat"]) {
  document.getElementById(id).addEventListener("click", () => {
    console.log(`${id} button clicked`);
  });
}
