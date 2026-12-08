/* Tessera Desk — sign-in through Privy (email, Google or a wallet).
   This file is bundled into public/privy.js by `npm run build` (build.mjs). It mounts Privy's own sign-in
   window and hands the signed-in wallet to the plain scripts on the page through window.TesseraPrivy.
   Email and Google users get a wallet made by Privy ("embedded"); wallet users keep their own wallet. */
import { createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { PrivyProvider, usePrivy, useWallets, useExportWallet } from "@privy-io/react-auth";
import { arbitrum } from "viem/chains";

const APP_ID = "cmxevlxmj00gz0glg20mkkads"; // public identifier of the Privy app, not a secret

const state = { ready: false, authenticated: false, address: null, embedded: false, email: null, provider: null, error: "" };
const api = { login: null, logout: null, exportWallet: null, token: null };
let stamp = "";

function publish(next) {
  Object.assign(state, next);
  const now = [state.ready, state.authenticated, state.address, state.email, !!state.provider, state.error].join("|");
  if (now === stamp) return;
  stamp = now;
  try { document.dispatchEvent(new CustomEvent("tessera-privy", { detail: state })); } catch (e) { /* old browser */ }
}

function Bridge() {
  const { ready, authenticated, user, login, logout, getAccessToken } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { exportWallet } = useExportWallet();
  api.login = login;
  api.logout = logout;
  api.exportWallet = exportWallet;
  api.token = getAccessToken;

  useEffect(() => {
    let stale = false;
    (async () => {
      if (!ready) return;
      if (!authenticated || !user) return publish({ ready: true, authenticated: false, address: null, embedded: false, email: null, provider: null, error: "" });
      const email = (user.email && user.email.address) || (user.google && user.google.email) || null;
      // only wallets that belong to this account count: a wallet that is merely installed in the browser does not
      const mine = new Set((user.linkedAccounts || []).filter((a) => a.type === "wallet" && a.address).map((a) => a.address.toLowerCase()));
      const own = (walletsReady ? wallets : []).filter((w) => w.address && mine.has(w.address.toLowerCase()));
      const pick = own.find((w) => w.walletClientType !== "privy") || own.find((w) => w.walletClientType === "privy") || null;
      if (!pick) return publish({ ready: true, authenticated: true, address: null, embedded: false, email, provider: null, error: "" });
      try {
        const provider = await pick.getEthereumProvider();
        if (stale) return;
        publish({ ready: true, authenticated: true, address: pick.address.toLowerCase(), embedded: pick.walletClientType === "privy", email, provider, error: "" });
      } catch (e) {
        if (!stale) publish({ ready: true, authenticated: true, address: null, embedded: false, email, provider: null, error: "wallet" });
      }
    })();
    return () => { stale = true; };
  }, [ready, authenticated, user, wallets, walletsReady]);

  return null;
}

window.TesseraPrivy = {
  state,
  login() { if (api.login) api.login(); },
  logout() { return api.logout ? api.logout() : Promise.resolve(); },
  // The signed-in visitor's access token, which the agent endpoint checks. null when signed out.
  token() { return state.authenticated && api.token ? Promise.resolve(api.token()).catch(() => null) : Promise.resolve(null); },
  // Opens Privy's own window showing the private key of the wallet made for this account. This site never sees the key.
  exportWallet() {
    if (!api.exportWallet || !state.embedded || !state.address) return Promise.reject(new Error("no embedded wallet"));
    return Promise.resolve(api.exportWallet({ address: state.address }));
  }
};

const host = document.createElement("div");
host.id = "tessera-privy";
document.body.appendChild(host);
createRoot(host).render(
  createElement(PrivyProvider, {
    appId: APP_ID,
    config: {
      loginMethods: ["email", "google", "wallet"],
      appearance: { theme: "dark", accentColor: "#ffffff", walletChainType: "ethereum-only" },
      embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
      defaultChain: arbitrum
    }
  }, createElement(Bridge))
);
