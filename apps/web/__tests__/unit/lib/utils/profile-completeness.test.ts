import { profileCompleteness } from "@/lib/utils/dashboard";

const empty = {
  bio: "",
  image: null,
  instagram: null,
  location: "",
  spotify_url: null,
  website: null,
};

describe(profileCompleteness, () => {
  it("is 0 without an artist", () => {
    expect(profileCompleteness(null)).toBe(0);
  });

  it("counts filled public fields", () => {
    expect(profileCompleteness(empty)).toBe(0);
    expect(
      profileCompleteness({
        ...empty,
        bio: "Band from Cabot",
        location: "Cabot, AR",
        image: "x.jpg",
      }),
    ).toBe(50);
  });
});
