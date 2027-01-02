// Browser fixture for test/run-graveyard-quote-icon.cjs: dead/graveyard chat
// content paints its text with a gradient, while pixel-mask icons use
// background-color: currentColor. A custom inline text color must not leak into
// the quote icons.
import React from "react";
import ReactDOM from "react-dom";
import "../src/css/main.css";
import "../src/css/game.css";

function Fixture() {
  return (
    <div className="game">
      <div className="message">
        <div
          className="content dead quote"
          data-testid="dead-content"
          style={{ color: "#90a3eb" }}
        >
          <i className="fas fa-quote-left" data-testid="dead-quote-left" />
          <span>quoted text</span>
          <i className="fas fa-quote-right" data-testid="dead-quote-right" />
        </div>
      </div>
      <div className="message">
        <div
          className="content"
          data-testid="alive-content"
          style={{ color: "#90a3eb" }}
        >
          <i className="fas fa-quote-left" data-testid="alive-quote-left" />
          <span>normal text</span>
        </div>
      </div>
    </div>
  );
}

ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__graveyardQuoteIconReady = true;
});
