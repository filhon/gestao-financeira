"use client";

import { createContext, useContext, useEffect, useState, useRef } from "react";
import {
  signOut,
  onIdTokenChanged,
  signInWithCustomToken,
  type User as FirebaseUser,
} from "firebase/auth";
import {
  doc,
  getDoc,
  getDocFromCache,
  setDoc,
  serverTimestamp,
  terminate,
  clearIndexedDbPersistence,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase/client";
import { clearPersistedQueries } from "@/lib/queryPersister";
import { appUrl } from "@/lib/suite";
import { UserProfile } from "@/lib/types";
import { useRouter } from "next/navigation";
import Cookies from "js-cookie";

interface AuthContextType {
  user: UserProfile | null;
  loading: boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

/** Registra o login com IP no servidor. Falhar aqui não impede de entrar. */
function logLogin(user: FirebaseUser, method: "suite") {
  user
    .getIdToken()
    .then((token) =>
      fetch("/api/internal/audit/login", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ method }),
      }),
    )
    .catch((err) => console.error("Login audit failed:", err));
}

/** Login da suíte (cookie do Contas) → custom token do Firebase do Financeiro. */
async function exchange(): Promise<{ uid: string; token: string } | number> {
  const res = await fetch("/api/auth/session", { method: "POST" });
  return res.ok ? res.json() : res.status;
}

function clearCookies() {
  Cookies.remove("auth_token");
  Cookies.remove("user_role");
  Cookies.remove("user_status");
}

/**
 * Sai do Firebase daqui e apaga o que ficou em disco. O cache local do Firestore
 * guarda dados financeiros e leituras do cache não passam pelas rules: limpa antes
 * do próximo usuário. terminate() inutiliza a instância: quem chama recarrega a página.
 */
async function clearLocalSession() {
  await signOut(auth);
  clearCookies();
  await terminate(db);
  // ponytail: falha se outra aba ainda segura o cache; ele fica até o
  // próximo logout sem abas abertas.
  await clearIndexedDbPersistence(db).catch(() => {});
  await clearPersistedQueries();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const profileLoadedRef = useRef(false);
  const leavingRef = useRef(false);
  // Uma conferência da sessão da suíte por carga de página.
  const checkedRef = useRef(false);

  useEffect(() => {
    // Use onIdTokenChanged instead of onAuthStateChanged so the cookie
    // is refreshed every time the Firebase SDK silently renews the token
    // (~every 55 minutes). onAuthStateChanged only fires on sign-in/out.
    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      if (leavingRef.current) return;
      if (firebaseUser && !checkedRef.current) {
        checkedRef.current = true;
        // A sessão da suíte pode ser de outra pessoa (trocou de conta no Contas):
        // confere em segundo plano, sem segurar a abertura do app.
        exchange()
          .then(async (r) => {
            if (r === 403) return window.location.assign("/sem-acesso");
            if (typeof r === "object" && r.uid !== firebaseUser.uid) {
              leavingRef.current = true;
              await clearLocalSession();
              window.location.reload();
            }
          })
          .catch((err) => console.error("Session check failed:", err));
      }
      if (firebaseUser) {
        try {
          // Refresh the auth cookie on every token change
          const token = await firebaseUser.getIdToken();
          Cookies.set("auth_token", token, { expires: 7 }); // 7 days

          // Only fetch the full profile on the first load (sign-in).
          // Subsequent token refreshes just update the cookie above.
          if (profileLoadedRef.current) {
            setLoading(false);
            return;
          }

          const applyProfile = (userData: UserProfile) => {
            // Mesma referência quando nada mudou: evita recarregar empresas
            setUser((prev) =>
              JSON.stringify(prev) === JSON.stringify(userData)
                ? prev
                : userData,
            );
            profileLoadedRef.current = true;
            Cookies.set("user_role", userData.role, { expires: 7 });

            // Backward compatibility: if status is missing but active is true, treat as 'active'
            // Old 'pending' status maps to 'pending_company_setup'
            let effectiveStatus =
              userData.status ||
              (userData.active ? "active" : "pending_company_setup");
            if ((effectiveStatus as string) === "pending") {
              effectiveStatus = "pending_company_setup";
            }
            Cookies.set("user_status", effectiveStatus, { expires: 7 });

            // Redirect based on status
            if (
              effectiveStatus === "pending_company_setup" &&
              window.location.pathname !== "/company-setup"
            ) {
              router.push("/company-setup");
            } else if (
              effectiveStatus === "pending_approval" &&
              window.location.pathname !== "/pending-approval"
            ) {
              router.push("/pending-approval");
            } else if (effectiveStatus === "active") {
              const path = window.location.pathname;
              if (path === "/" || path === "/login") {
                router.push("/dashboard");
              }
            }
          };

          const userDocRef = doc(db, "users", firebaseUser.uid);

          // Cache local primeiro: com o perfil já em disco o app abre sem
          // esperar a rede, e o servidor confirma em segundo plano. Perfil
          // inexistente só é decidido pelo servidor (criação abaixo).
          const cachedDoc = await getDocFromCache(userDocRef).catch(() => null);
          if (cachedDoc?.exists()) {
            applyProfile(cachedDoc.data() as UserProfile);
            setLoading(false);
            getDoc(userDocRef)
              .then((fresh) => {
                if (fresh.exists()) applyProfile(fresh.data() as UserProfile);
              })
              .catch((error) =>
                console.error("Error revalidating user profile:", error),
              );
            return;
          }

          // Fetch user profile from Firestore
          const userDoc = await getDoc(userDocRef);

          if (userDoc.exists()) {
            applyProfile(userDoc.data() as UserProfile);
          } else {
            // 1º acesso pela suíte: a troca de token já criou o usuário com nome e e-mail.
            const newUser: UserProfile = {
              uid: firebaseUser.uid,
              email: firebaseUser.email ?? "",
              displayName: firebaseUser.displayName || "User",
              ...(firebaseUser.photoURL && { photoURL: firebaseUser.photoURL }),
              role: "user", // Default role for new users
              companyRoles: {},
              active: false, // Pending company setup
              status: "pending_company_setup",
              createdAt: new Date(),
              updatedAt: new Date(),
            };

            await setDoc(userDocRef, {
              ...newUser,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });

            setUser(newUser);
            profileLoadedRef.current = true;
            Cookies.set("user_role", newUser.role, { expires: 7 });
            Cookies.set("user_status", "pending_company_setup", {
              expires: 7,
            });
            router.push("/company-setup");
          }
        } catch (error) {
          console.error("Error fetching user profile:", error);
          // Don't destroy the session on transient errors (e.g. network
          // hiccups when the tab was in the background). If a user was
          // already loaded, keep it — the Firebase Auth session is still
          // valid and a page refresh will recover automatically.
          if (!profileLoadedRef.current) {
            // Only clear state if we never successfully loaded a profile
            setUser(null);
            clearCookies();
          }
        }
      } else {
        // Sem login no Firebase daqui: entra com a sessão da suíte, se houver.
        // Sem ela (401), o proxy leva ao login do Contas na próxima navegação.
        checkedRef.current = true;
        const r = await exchange().catch(() => 0);
        if (typeof r === "object") {
          try {
            const { user: signedIn } = await signInWithCustomToken(auth, r.token);
            logLogin(signedIn, "suite");
            return; // onIdTokenChanged dispara de novo com o usuário
          } catch (error) {
            console.error("Error signing in with suite session:", error);
          }
        }
        if (r === 403) return window.location.assign("/sem-acesso");
        setUser(null);
        profileLoadedRef.current = false;
        clearCookies();
      }
      setLoading(false);
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Changed dependency from [router] to [] to prevent unnecessary re-subscriptions

  // Sair do Financeiro = sair da suíte: o Contas apaga o cookie de todos os apps.
  const logout = async () => {
    leavingRef.current = true;
    try {
      await clearLocalSession();
    } catch (error) {
      console.error("Error logging out:", error);
    }
    window.location.assign(`${appUrl("contas")}/sair`);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
