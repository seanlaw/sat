import { createContext } from "react";
import type { Vault } from "./vault";

export const VaultContext = createContext<Vault | null>(null);
