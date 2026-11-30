import { z } from "zod";

export const studentSessionDeadlineSchema = z.object({
  deadline: z.iso.datetime(),
});
export type StudentSessionDeadline = z.infer<
  typeof studentSessionDeadlineSchema
>;
