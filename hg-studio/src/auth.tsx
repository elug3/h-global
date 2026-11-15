import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { api, type Staff } from "./api/client";

type Role = "cs" | "manager" | "owner";

type Auth = {
  staff: Staff;
  logout: () => Promise<void>;
  can: (role: Role) => boolean;
};

const rank: Record<string, number> = { cs: 1, manager: 2, owner: 3 };
const AuthContext = createContext<Auth | null>(null);

/** Signed-in staff from the session loader. The session itself is an HttpOnly cookie. */
export function AuthProvider({ staff, children }: { staff: Staff; children: ReactNode }) {
  const navigate = useNavigate();

  const logout = useCallback(async () => {
    await api.POST("/studio-api/auth/logout").catch(() => undefined);
    navigate("/login", { replace: true });
  }, [navigate]);

  const can = useCallback((role: Role) => rank[staff.role] >= rank[role], [staff]);

  const value = useMemo(() => ({ staff, logout, can }), [staff, logout, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const a = useContext(AuthContext);
  if (!a) throw new Error("useAuth outside AuthProvider");
  return a;
}
