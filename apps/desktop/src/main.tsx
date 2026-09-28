import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./style.css";

const avatar =
  new URLSearchParams(window.location.search).get("view") === "avatar";
const root = ReactDOM.createRoot(document.getElementById("root")!);

if (avatar) {
  document.body.classList.add("avatar-window");
  void import("./avatar/AvatarApp").then(({ AvatarApp }) =>
    root.render(<AvatarApp />),
  );
} else {
  root.render(<App />);
}
