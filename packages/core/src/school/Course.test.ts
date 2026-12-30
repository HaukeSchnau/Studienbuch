import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Ids } from "@stu/sync";
import type { Notebook } from "../notebook/Notebook.ts";
import { Course } from "./Course.ts";
import type { School } from "./School.ts";

// A course's space has an id of its own, and the course is only its key there. Code that looked a
// course up among the spaces once passed every test.
describe("Ids.SpaceId", () => {
  it("is what a school's and a notebook's id are, and what no course's id is", () => {
    expectTypeOf<School.Id>().toExtend<Ids.SpaceId>();
    expectTypeOf<Notebook.Id>().toExtend<Ids.SpaceId>();
    expectTypeOf<Course.Id>().not.toExtend<Ids.SpaceId>();

    const [space, course] = [Ids.SpaceId.make("course-0f"), Course.Id.make("ma")];

    // @ts-expect-error a space never has its course's id
    expect(space === course).toBe(false);
    // @ts-expect-error nor is a course found among the spaces
    expect(new Set([space]).has(course)).toBe(false);
  });
});
