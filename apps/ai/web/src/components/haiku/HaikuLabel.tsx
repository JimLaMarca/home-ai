import CloudOutlinedIcon from "@mui/icons-material/CloudOutlined";
import Box from "@mui/material/Box";
import { describeHaikuSwitches, HAIKU_SWITCHES, type HaikuSwitch } from "../../../../shared/haiku-switches.ts";

/**
 * Stays above the prompt during a Haiku chat, so you always know who gets what you type.
 */
export function HaikuLabel({ canSee }: { canSee: HaikuSwitch[] }) {
  const everythingIsOn = canSee.length === HAIKU_SWITCHES.length;
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        paddingX: 2,
        paddingY: 0.75,
        borderTop: 1,
        borderColor: "divider",
        color: "warning.main",
        fontSize: 13,
      }}
    >
      <CloudOutlinedIcon sx={{ fontSize: 16 }} />
      <span>Haiku · {everythingIsOn ? "everything is on" : `can see: ${describeHaikuSwitches(canSee)}`}</span>
    </Box>
  );
}
