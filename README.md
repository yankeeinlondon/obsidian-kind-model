
# Kind Model Plugin

![banner image](./images/kind-model-banner-1024.png)

## Overview

This repo is a plugin for the popular [Obsidian](https://obsidian.md) editor and extends its functionality to produce "kinded models" of entities you want to represent in your PKM.

A **kind** is defined by a markdown file in your vault carrying a `#kind/<name>` tag, and ordinary pages classify themselves with tags whose first segment is that kind name (for example `#software/productivity/ide`). The plugin recognizes those tags and turns them into resolvable links, queries, and rendered summaries. See the [classification hierarchy](docs/classification-hierarchy.md) for the full tag convention, and the [Kind Model overview](docs/kind-model-overview.md) for a tour of everything the plugin does. The plugin's settings tab is shown below:

![modal config](./images/kind-model-config.png)

### What's so good about a Kind?

Ok so I can define a **kind**. Why should I care? What does it do? Before we lose you -- _ye of little faith_ -- let's cover a couple of the top benefits:

- **Classification**

  You can classify any _kinded_ page with a few different classification schemes. The default scheme is **category/subcategory** which allows you to associate each kinded page with a "category" and a more specific "sub-category" (should you want).

  A _kinded_ entity doesn't need to classify itself but by doing so it creates a link to a page which then shows the aggregation of all pages which share this classification. This _abstracted_ relationship is often more powerful than just a direct relationship as it not only helps contextualize in its own right it provides an easily navigable solution for discovery (aka, what things are related to my current thing).

  Ideas are sometimes hard to follow without concrete examples, so let's imagine we've defined a **kind** called `Software Product` and that we have two pages which _implement_ this kind:

  - Adobe Lightroom
    - category: "[[Audio Visual]]",
    - subcategory: "[[Photo Mgmt]]"
  - Apple's Final Cut
    - category: "[[Audio Visual]]",
    - subcategory: "[[Video Production]]"

  Now since both products have been given the same category, you can click through to the _category page_ and it will automatically (via a dataview query) show both products. This means you can focus on the individual items but also get the _aggregation_ for free. The same applies to the sub-category too but in our example here, they vary and so what you'd see is a more fine grained aggregation of the software that matches both the category and subcategory.

- **Direct Relationships**

  While classification provides a nice way to contextualize a _kinded page_ and identify peers of that entity, it's often important to draw out direct relationships between one entity and another. Importantly, a direct relationship can be between two pages of _the same kind_ but often it is a means to map one kind of page to another.

- **Metrics**

  Metrics are data points which we capture in life. They are always _numeric_ and they always relate to some sort of _unit of measure_(UOM). With this plugin, you can express which metrics a particular kind can capture and what UOM should be assumed. What's nice about this is that not only are authors of a given page able to be reminded of the precise metrics that are available to the page but when you are looking at a query across an aggregation of this kind you can see the same metrics reported back to you.

Classification is the implemented core and is covered in the documentation linked below. Direct relationships and metrics are declared in the plugin's type layer (frontmatter shapes such as `__reln_*` and `__metric_*`) but have no runtime reader yet; see [Kind definition pages](docs/page-types/kind-defn-page.md) for the current limits.

## More Details

There are more details should you choose to accept your mission of creating a PR, they can be found here:

- [Kind Model overview](docs/kind-model-overview.md)
- [Classification hierarchy](docs/classification-hierarchy.md)
- [Page API](docs/page-api.md)
- [Query Handlers](docs/km-handlers.md)
- [KM block rendering flow](docs/km-render-flow.md)
