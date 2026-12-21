import { AccountGate } from "../shared/AccountGate";
import { renderPage } from "../shared/renderPage";
import { HomePage } from "./HomePage";
import { LoginPage } from "./LoginPage";

const isLoginPage = window.location.pathname === "/login";

renderPage(isLoginPage ? <LoginPage /> : <AccountGate>{(account) => <HomePage account={account} />}</AccountGate>);
