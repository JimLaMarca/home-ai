import Card from "@mui/material/Card";
import CardActionArea from "@mui/material/CardActionArea";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import type { AppTile } from "../../src/http/protocol.ts";

/**
 * One app on the home page. An app that failed to start is grayed out.
 */
export function AppTileCard({ app }: { app: AppTile }) {
  return (
    <Card variant="outlined">
      <CardActionArea
        href={app.href}
        disabled={!app.available}
        sx={{ height: "100%", opacity: app.available ? 1 : 0.5 }}
      >
        <CardContent>
          <Typography component="h2" variant="h6">
            {app.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {app.available ? app.description : "Not running right now."}
          </Typography>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}
