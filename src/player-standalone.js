import { hydratePlayers } from "./player.js";
import { enhanceReport } from "./fx.js";
import { installFischer } from "./fischer.js";
hydratePlayers();
enhanceReport(document.querySelector("main"));
installFischer();
