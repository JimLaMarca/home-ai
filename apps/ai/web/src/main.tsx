import { AccountGate } from "../../../../web/shared/AccountGate";
import { renderPage } from "../../../../web/shared/renderPage";
import { App } from "./App";

// The app, and everything that calls the API, only starts once you're signed in.
renderPage(<AccountGate>{(account) => <App account={account} />}</AccountGate>);
