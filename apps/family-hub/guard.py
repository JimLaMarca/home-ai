"""Runs inside Family Hub's container, in front of Family Hub.

Family Hub has no login. The home server's gateway checks yours, but a website you have open on the
same computer could still try to reach it directly. So this only answers requests that use one of our
addresses, and refuses any that another website sent.
"""

import os

import httpx
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import FileResponse, PlainTextResponse, Response
from starlette.routing import Route

from family_hub import calendar_sync

fetch_calendar = calendar_sync.fetch_ics


def fetch_calendar_privately(url):
    """Family Hub shows calendar errors on the screen, and they'd include the private link. These
    say what went wrong without it."""
    try:
        return fetch_calendar(url)
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        raise RuntimeError(f"the calendar link was refused ({status})") from None
    except Exception:
        raise RuntimeError("couldn't reach the calendar") from None


# This has to come before family_hub.app, which starts reading the calendar as soon as it loads.
calendar_sync.fetch_ics = fetch_calendar_privately

from family_hub.app import app as family_hub  # noqa: E402


def show_sources(request):
    """The page behind the weather and climate cards: where their numbers come from."""
    return FileResponse("/app/sources.html")


def send_styles(request):
    """Family Hub's own styles, plus one line: it shows empty "3D Printer" and "Fleet" (home servers)
    boxes next to the weather, even though nobody here set those up."""
    with open("/app/src/family_hub/web/static/styles.css", encoding="utf-8") as file:
        styles = file.read() + "\n#printer-slot, #fleet-slot { display: none; }\n"
    return Response(styles, media_type="text/css")


# First in line, since Family Hub answers every other address itself.
family_hub.router.routes[:0] = [
    Route("/home-ai/sources", show_sources),
    Route("/styles.css", send_styles),
]


class RefuseOtherWebsites:
    """Browsers say which website sent a request that changes something, in the Origin header."""

    def __init__(self, app, own_origin):
        self.app = app
        self.own_origin = own_origin

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            origin = dict(scope["headers"]).get(b"origin")
            if origin is not None and origin.decode("latin-1") != self.own_origin:
                response = PlainTextResponse("Forbidden", status_code=403)
                return await response(scope, receive, send)
        await self.app(scope, receive, send)


app = TrustedHostMiddleware(
    RefuseOtherWebsites(family_hub, os.environ["GUARD_ORIGIN"]),
    allowed_hosts=["127.0.0.1", os.environ["GUARD_HOST"]],
    www_redirect=False,
)
