import { AccountGate } from "#shared/AccountGate.tsx";
import { renderPage } from "#shared/renderPage.tsx";
import { App } from "./App";

// The app, and everything that calls the API, only starts once you're signed in.
renderPage(<AccountGate>{(account) => <App account={account} />}</AccountGate>);
