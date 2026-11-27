import { Elysia } from "elysia";
import { LastInstanceOwnerError, listUsers, updateUser, UserValidationError } from "../../db/repo";
import { requireInstanceAdminUser } from "../../utils/access";
import { fail, ok } from "../response";

export const usersRoutes = new Elysia()
	.get("/users", async ({ request, set }) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		return ok(await listUsers());
	})
	.patch("/users/:id", async ({ params: { id }, body, request, set }: any) => {
		const guard = requireInstanceAdminUser(request);
		if ("status" in guard) {
			set.status = guard.status;
			return fail(guard.message);
		}
		if (body?.disabled === true && id === guard.id) {
			set.status = 400;
			return fail("You cannot disable your own account");
		}
		if (body?.disabled !== undefined && typeof body.disabled !== "boolean") {
			set.status = 400;
			return fail("disabled must be a boolean");
		}
		try {
			const user = await updateUser(id, {
				instanceRole: body?.instanceRole !== undefined ? String(body.instanceRole) : undefined,
				disabled: body?.disabled,
			});
			if (!user) {
				set.status = 404;
				return fail("User not found");
			}
			return ok(user);
		} catch (error) {
			if (error instanceof LastInstanceOwnerError || error instanceof UserValidationError) {
				set.status = 400;
				return fail(error.message);
			}
			throw error;
		}
	});
