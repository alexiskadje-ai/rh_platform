import type { DefaultSession } from "next-auth";
import type { Role, UserStatus } from "@prisma/client";

declare module "next-auth" {
  interface User {
    role: Role;
    status: UserStatus;
    isVerified: boolean;
    mustChangePassword: boolean;
    firstName: string;
    lastName: string;
    sessionVersion: number;
  }

  interface Session {
    user: {
      id: string;
      role: Role;
      status: UserStatus;
      isVerified: boolean;
      mustChangePassword: boolean;
      firstName: string;
      lastName: string;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role: Role;
    status: UserStatus;
    isVerified: boolean;
    mustChangePassword: boolean;
    firstName: string;
    lastName: string;
    sessionVersion: number;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    role: Role;
    status: UserStatus;
    isVerified: boolean;
    mustChangePassword: boolean;
    firstName: string;
    lastName: string;
    sessionVersion: number;
  }
}
