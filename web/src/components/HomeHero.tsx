import { signInUrl } from "../auth-navigation.js";
import { ArrowRightIcon, SearchIcon } from "./icons.js";
import { Button, TextField } from "./ui/index.js";
import { RecipePhotoDemo } from "./RecipePhotoDemo.js";

interface HomeHeroProps {
  readonly canManage: boolean;
}

function RecipeSearch() {
  return (
    <>
      <form
        action="/recipes"
        className="recipe-search"
        method="get"
        role="search"
      >
        <TextField
          autoComplete="off"
          id="recipe-search"
          icon={<SearchIcon />}
          label="Search saved recipes"
          labelMode="sr-only"
          name="query"
          placeholder="What are you craving?"
          type="search"
        />
        <Button
          icon={<ArrowRightIcon />}
          size="large"
          type="submit"
        >
          Search
        </Button>
      </form>
      <p className="home-hero__search-hint">
        Search titles, ingredients, notes, categories, and tags.
      </p>
    </>
  );
}

function HomeLinks() {
  return (
    <div className="home-hero__links">
      <a href="#featured">
        Today’s featured picks
        <ArrowRightIcon />
      </a>
      <a href="/recipes">Browse the full collection</a>
    </div>
  );
}

function HomeActions({ canManage }: HomeHeroProps) {
  return (
    <div
      className={`home-hero__actions${canManage ? "" : " home-hero__guest-actions"}`}
    >
      {canManage ? null : <h2>Find your next favorite</h2>}
      <RecipeSearch />
      {canManage ? null : (
        <a
          className="button button--secondary home-hero__first-recipe"
          href={signInUrl("/drafts/new")}
        >
          Start with your first recipe
          <ArrowRightIcon />
        </a>
      )}
      <HomeLinks />
    </div>
  );
}

/**
 * Prioritizes recipe discovery for signed-in visitors and the photo-to-draft
 * story for others, while keeping each experience's focus order aligned with
 * its reading order.
 */
export function HomeHero({ canManage }: HomeHeroProps) {
  return (
    <section
      aria-labelledby="home-heading"
      className={`home-hero ${canManage ? "home-hero--member" : "home-hero--guest"}`}
    >
      <div className="home-hero__copy">
        <h1 id="home-heading">
          Keep the recipes{" "}
          <span>worth passing down.</span>
        </h1>
        <p className="home-hero__intro">
          Gather handwritten favorites, weeknight regulars, and the
          dishes that always bring everyone back to the table.
        </p>
      </div>
      {canManage ? (
        <HomeActions canManage={canManage} key="home-actions" />
      ) : null}
      <RecipePhotoDemo canManage={canManage} key="photo-demo" />
      {canManage ? null : (
        <HomeActions canManage={canManage} key="home-actions" />
      )}
    </section>
  );
}
