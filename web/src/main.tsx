import type { ReactNode } from "react";
import { AccountGate } from "#shared/AccountGate.tsx";
import { renderPage } from "#shared/renderPage.tsx";
import { AdminPage } from "./admin/AdminPage";
import { HomePage } from "./HomePage";
import { InvitePage } from "./links/InvitePage";
import { ResetPasswordPage } from "./links/ResetPasswordPage";
import { LoginPage } from "./LoginPage";

function choosePage(pathname: string): ReactNode {
  if (pathname === "/login") return <LoginPage />;
  if (pathname === "/invite") return <InvitePage />;
  if (pathname === "/reset-password") return <ResetPasswordPage />;
  return (
    <AccountGate>
      {(account) =>
        pathname === "/admin" && account?.admin ? <AdminPage account={account} /> : <HomePage account={account} />
      }
    </AccountGate>
  );
}

renderPage(choosePage(window.location.pathname));
