import { User } from "./models/user.js";

export interface AdminUser { id: string; loginId: string; passwordHash: string }

export interface UserRepo {
  findByLoginId(loginId: string): Promise<AdminUser | null>;
  findById(id: string): Promise<AdminUser | null>;
}

const toAdmin = (u: { _id: unknown; loginId: string; passwordHash: string } | null): AdminUser | null =>
  u && { id: String(u._id), loginId: u.loginId, passwordHash: u.passwordHash };

export const mongoUsers: UserRepo = {
  findByLoginId: async (loginId) => toAdmin(await User.findOne({ loginId: loginId.trim().toLowerCase() }).lean()),
  findById: async (id) => (/^[a-f\d]{24}$/i.test(id) ? toAdmin(await User.findById(id).lean()) : null),
};
