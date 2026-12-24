import type { ReactNode } from "react";
import { AccountGate } from "../shared/AccountGate";
import { renderPage } from "../shared/renderPage";
import { AdminPage } from "./admin/AdminPage";
import { HomePage } from "./HomePage";
import { InvitePage } from "./InvitePage";
import { LoginPage } from "./LoginPage";

function choosePage(pathname: string): ReactNode {
  if (pathname === "/login") return <LoginPage />;
  if (pathname === "/invite") return <InvitePage />;
  return <AccountGate>{(account) => (pathname === "/admin" && account?.admin ? <AdminPage account={account} /> : <HomePage account={account} />)}</AccountGate>;
}

renderPage(choosePage(window.location.pathname));
