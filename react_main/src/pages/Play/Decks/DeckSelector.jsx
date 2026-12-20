import React, { useContext, useEffect, useRef, useState } from "react";
import "css/buttons.css";
import "css/host.css";
import "css/deck.css";
import "css/play.css";
import { useLocation, Link } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { useErrorAlert } from "../../../components/Alerts";
import { UserContext } from "../../../Contexts";
import axios from "axios";
import { ItemList, filterProfanity } from "../../../components/Basic";
import { PageNav, SearchBar } from "../../../components/Nav";
import { camelCase } from "../../../utils";
import AnonymousDeck from "../../../components/Deck";
import { SiteInfoContext } from "../../../Contexts";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";
import { Button } from "@mui/material";
import { VoteWidget } from "../../../components/VoteWidget";
import { LatestRequest } from "../../../lib/latestRequest";
import { Loading } from "../../../components/Loading";

export default function DeckSelector() {
  const [listType, setListType] = useState("featured");
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [searchVal, setSearchVal] = useState("");
  const [decks, setDecks] = useState([]);
  const [selDeck, setSelDeck] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const listRequest = useRef(new LatestRequest());

  const location = useLocation();
  const navigate = useNavigate();
  const errorAlert = useErrorAlert();

  const user = useContext(UserContext);

  useEffect(() => {
    document.title = "Character Decks | UltiMafia";
    const params = new URLSearchParams(location.search);

    if (params.get("deck")) {
      const request = listRequest.current.begin();
      axios
        .get(`/api/deck/${encodeURIComponent(params.get("deck"))}`, { signal: request.signal })
        .then((res) => {
          if (!request.isCurrent()) return;
          res.data.name = filterProfanity(res.data.name, user.settings);
          setSelDeck(res.data);
          setDecks([res.data]);
          setPageCount(1);
          setListType("id");
          setLoading(false);
        })
        .catch((error) => {
          if (!request.isCurrent()) return;
          setLoading(false);
          setLoadFailed(true);
          errorAlert(error);
        });
    } else getDeckList(listType, page);
    return () => listRequest.current.invalidate();
  }, []);

  function getDeckList(listType, page, query) {
    const request = listRequest.current.begin();
    setLoading(true);
    setLoadFailed(false);
    setListType(listType);
    axios
      .get(
        `/api/deck/${camelCase(listType)}`,
        { params: { page, query: query || "" }, signal: request.signal }
      )
      .then((res) => {
        if (!request.isCurrent()) return;
        setPage(page);
        setDecks(res.data.decks);
        setPageCount(res.data.pages);
        setLoading(false);
      })
      .catch((error) => {
        if (!request.isCurrent()) return;
        setLoadFailed(true);
        setLoading(false);
        errorAlert(error);
      });
  }

  function onHostNavClick(listType) {
    setSearchVal("");
    getDeckList(listType, 1);
  }

  function onSearchInput(query) {
    setSearchVal(query);

    if (query.length) getDeckList("search", 1, query);
    else getDeckList("featured", 1);
  }

  function onPageNav(page) {
    var args = [listType, page];

    if (searchVal.length) args.push(searchVal);

    getDeckList(...args);
  }

  function onSelectDeck(deck) {
    setSelDeck(deck);
    localStorage.setItem("hostOptions.anonymousDeck", deck.id);
  }

  function onEditDeck(deck) {
    navigate(`/play/createDeck?edit=${deck.id}`);
  }

  function onDelDeck(deck) {
    if (!window.confirm(`Delete "${deck.name}"?`)) return;
    axios
      .post("/api/deck/delete", { id: deck.id })
      .then(() => {
        getDeckList(listType, page, searchVal);
      })
      .catch(errorAlert);
  }

  const hostButtonLabels = ["Featured", "Popular", "Yours"];
  const hostButtons = hostButtonLabels.map((label) => (
    <Button variant="text" size="small"
      aria-pressed={listType.toLowerCase() === label.toLowerCase()}
      onClick={() => onHostNavClick(label)}
      key={label}
    >{label}</Button>
  ));

  return (
    <div className="span-panel main host deck-browser">
      <h2>Character decks</h2>
      <div className="bot-bar">
        {hostButtons}
        <SearchBar
          value={searchVal}
          placeholder="🔎 Deck Name"
          onInput={onSearchInput}
        />
        <Button component={Link} to="/play/createDeck" sx={{ ml: "auto" }}>
          Create New Deck
        </Button>
      </div>
      {loading ? <Loading small /> : loadFailed ? <p>Could not load decks.</p> : decks.length === 0 ? <p>No decks found.</p> : <ItemList
        items={decks}
        map={(deck) => {
          return (
            <DeckRow
              deck={deck}
              sel={selDeck}
              listType={listType}
              onSelect={onSelectDeck}
              onEdit={onEditDeck}
              onDel={onDelDeck}
              odd={decks.indexOf(deck) % 2 === 1}
              decks={decks}
              setDecks={setDecks}
              key={deck.id}
            />
          );
        }}
        empty="No decks"
      />}
      {!loading && !loadFailed && <PageNav page={page} maxPage={pageCount} onNav={onPageNav} />}
    </div>
  );
}

function DeckRow(props) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const [redirect, setRedirect] = useState(false);

  if (redirect) return <Navigate to={redirect} />;

  return (
    <div className={`row ${props.odd ? "odd" : ""}`}>
      {user.loggedIn && (
        <div className="deck-vote-wrapper">
          <VoteWidget
            item={props.deck}
            itemType="deck"
            itemHolder={props.decks}
            setItemHolder={props.setDecks}
          />
        </div>
      )}
      <div className="deck-wrapper">
        <AnonymousDeck deck={props.deck} />
      </div>
      <div className="deck-buttons-wrapper">
        {/*Create a button that lets a user host a game with the deck ID selected */}
        {user.loggedIn && (
          <Button size="small" variant="text"
            onClick={() => {
              setRedirect(`/play/host?deck=${props.deck.id}`);
            }}
          >Host</Button>
        )}
        {/*Create a button that lets the user edit the deck*/}
        {user.loggedIn && props.listType === "Yours" && (
          <Button size="small" variant="text"
            onClick={() => props.onEdit(props.deck)}
          >Edit</Button>
        )}
        {/*Create a button that lets a user copy the deck ID*/}
        {user.loggedIn && (
          <Button size="small" variant="text"
            onClick={() => {
              navigator.clipboard.writeText(props.deck.id);
              siteInfo.showAlert("Copied deck ID to clipboard", "success");
            }}
          >Copy ID</Button>
        )}
        {/*Create a button that lets the user delete the deck*/}
        {user.loggedIn && props.listType === "Yours" && (
          <Button size="small" variant="text" color="error"
            onClick={() => props.onDel(props.deck)}
          >Delete</Button>
        )}
      </div>
    </div>
  );
}
