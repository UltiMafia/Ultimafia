import React, { useRef, useState } from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { ConversationView } from "../src/components/dms/DmPanel";
import { UserContext, SiteInfoContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import happy from "../src/images/emotes/happy.webp";
import "../src/css/main.css";
import "../src/css/user.css";

document.documentElement.classList.add("dark-mode");
const user = { id: "me", loggedIn: true, settings: {}, perms: {}, itemsOwned: {}, autoContrastColor: (color) => color };
const site = { roles: {}, emojis: {}, emotes: {}, stickers: {}, showAlert() {} };
const sender = { id: "other", name: "Other player", avatar: false, customStickers: { ":fixture:": { name: "Fixture sticker", path: happy.replace(/^\//, "") } } };
const channel = { id: "public", public: true, messages: [
  { id: "a", sender, date: Date.now(), content: "Hello public room" },
  { id: "b", sender, date: Date.now(), content: ":fixture:" },
] };
window.__sharedChat = { sent: [] };
function Fixture() {
  const [text, setText] = useState("");
  const ref = useRef(null);
  return <div style={{ height: 480, display: "flex", flexDirection: "column" }}>
    <ConversationView user={user} socket={{ send: (...args) => window.__sharedChat.sent.push(args) }}
      channel={channel} currentChannelId="public" current={channel} publicRoom
      textInput={text} setTextInput={setText} onSend={(value) => { window.__sharedChat.sent.push(["sendMessage", value]); setText(""); }}
      clearSendError={() => {}} messageListRef={ref} onMessagesScroll={() => {}} />
  </div>;
}
ReactDOM.render(<ThemeProvider theme={getSiteTheme(null, "dark")} defaultMode="dark"><CssBaseline />
  <BrowserRouter><SiteInfoContext.Provider value={site}><UserContext.Provider value={user}><Fixture /></UserContext.Provider></SiteInfoContext.Provider></BrowserRouter>
</ThemeProvider>, document.getElementById("root"));
