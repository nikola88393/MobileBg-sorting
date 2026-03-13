(() => {
  const CONFIG = {
    apiBase: "https://api.mobile.bg/mob_api/srcresults",
    advertsPerPage: 20,
    concurrency: 5,
    batchDelayMs: 200,
    maxAutoDiscoveryPages: 500,
    maxNoProgressBatches: 2,
    selectors: {
      listContainer: ".ads2023",
      listCard: ".item"
    },
    banner: {
      id: "mobilebg-global-price-sort-banner",
      loadingText: "Sorting listings globally by price...",
      loadedText: (count) => `Loaded ${count} listings sorted by price`
    },
    styleId: "mobilebg-global-price-sort-style"
  };

  let isRunning = false;

  function log(...args) {
    console.log("[Mobile.bg Global Sort]", ...args);
  }

  function warn(...args) {
    console.warn("[Mobile.bg Global Sort]", ...args);
  }

  function error(...args) {
    console.error("[Mobile.bg Global Sort]", ...args);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeRequestUri(value) {
    if (value === null || value === undefined) {
      return "";
    }

    let normalized = String(value).trim();
    try {
      normalized = decodeURIComponent(normalized);
    } catch (_err) {
      // Ignore malformed escape sequences and use the original value.
    }

    return normalized.replace(/^\/+/, "");
  }

  function looksLikeSearchRequestUri(requestUri) {
    if (!requestUri) {
      return false;
    }

    const uri = requestUri.toLowerCase();
    return uri === "obiavi" || uri.startsWith("obiavi/") || uri.includes("/obiavi/");
  }

  function isSearchResultsPage() {
    const hostMatches = /(^|\.)mobile\.bg$/i.test(window.location.hostname);
    const requestUri = getRequestUriFromLocation();
    const pathLooksLikeSearch = looksLikeSearchRequestUri(requestUri);

    return hostMatches && pathLooksLikeSearch;
  }

  function getRequestUriFromLocation() {
    const query = new URLSearchParams(window.location.search);
    const fromQuery = normalizeRequestUri(query.get("request_uri"));
    if (fromQuery) {
      return fromQuery;
    }

    return normalizeRequestUri(window.location.pathname);
  }

  function stripPaginationFromRequestUri(requestUri) {
    if (!requestUri) {
      return "";
    }

    const segments = String(requestUri)
      .split("/")
      .filter((segment) => segment !== "");

    const cleaned = segments.filter((segment) => !/^p-\d+$/i.test(segment));
    return cleaned.join("/");
  }

  function buildRequestUriForPage(baseRequestUri, page) {
    if (!baseRequestUri) {
      return "";
    }

    if (page <= 1) {
      return baseRequestUri;
    }

    return `${baseRequestUri}/p-${page}`;
  }

  async function waitForElement(selector, timeoutMs = 10000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const element = document.querySelector(selector);
      if (element) {
        return element;
      }
      await sleep(200);
    }

    return null;
  }

  function buildApiUrl(page, baseRequestUri) {
    const apiUrl = new URL(`${CONFIG.apiBase}/${page}`);
    const requestUriForPage = buildRequestUriForPage(baseRequestUri, page);
    apiUrl.searchParams.set("request_uri", requestUriForPage);

    const currentQuery = new URLSearchParams(window.location.search);
    const ignoredKeys = new Set(["request_uri", "page", "p", "pg"]);
    for (const [key, value] of currentQuery.entries()) {
      if (ignoredKeys.has(key.toLowerCase())) {
        continue;
      }
      apiUrl.searchParams.append(key, value);
    }

    return apiUrl.toString();
  }

  function parseMoneyNumber(rawToken) {
    if (typeof rawToken !== "string" || !rawToken.trim()) {
      return Number.NaN;
    }

    let token = rawToken
      .replace(/\u00A0/g, " ")
      .replace(/[^\d\s.,]/g, "")
      .trim()
      .replace(/\s+/g, "");

    const hasDot = token.includes(".");
    const hasComma = token.includes(",");

    if (hasDot && hasComma) {
      const lastDot = token.lastIndexOf(".");
      const lastComma = token.lastIndexOf(",");
      const decimalSeparator = lastDot > lastComma ? "." : ",";
      const thousandsSeparator = decimalSeparator === "." ? "," : ".";

      token = token.split(thousandsSeparator).join("");
      if (decimalSeparator === ",") {
        token = token.replace(",", ".");
      }
    } else if (hasComma) {
      if (/\,\d{1,2}$/.test(token)) {
        token = token.replace(",", ".");
      } else {
        token = token.replace(/,/g, "");
      }
    } else if (hasDot) {
      if (!/\.\d{1,2}$/.test(token)) {
        token = token.replace(/\./g, "");
      }
    }

    const parsed = Number.parseFloat(token);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }

  function parseEurPrice(priceText) {
    if (typeof priceText !== "string" || !priceText.trim()) {
      return Number.POSITIVE_INFINITY;
    }

    const eurMatches = [...priceText.matchAll(/([\d\s.,\u00A0]+)\s*€/g)];
    const eurValues = eurMatches
      .map((match) => parseMoneyNumber(String(match[1] || "")))
      .filter((value) => Number.isFinite(value) && value > 0);

    if (eurValues.length > 0) {
      return Math.min(...eurValues);
    }

    const bgnMatches = [...priceText.matchAll(/([\d\s.,\u00A0]+)\s*лв\.?/gi)];
    const bgnValues = bgnMatches
      .map((match) => parseMoneyNumber(String(match[1] || "")))
      .filter((value) => Number.isFinite(value) && value > 0);

    if (bgnValues.length > 0) {
      const minBgn = Math.min(...bgnValues);
      return minBgn / 1.95583;
    }

    return Number.POSITIVE_INFINITY;
  }

  function parseAdvertsCount(rawCount) {
    const digitsOnly = String(rawCount === null || rawCount === undefined ? "" : rawCount)
      .replace(/\D/g, "");
    if (!digitsOnly) {
      return 0;
    }

    const parsed = Number.parseInt(digitsOnly, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function getAdvertKey(advert) {
    if (advert && advert.ida) {
      return `ida:${String(advert.ida)}`;
    }

    if (advert && advert.idalink) {
      return `idalink:${String(advert.idalink)}`;
    }

    const title = advert && advert.title ? String(advert.title) : "";
    const price = advert && advert.price ? String(advert.price) : "";
    const year = advert && advert.year ? String(advert.year) : "";
    const locat = advert && advert.locat ? String(advert.locat) : "";

    return `fallback:${title}|${price}|${year}|${locat}`;
  }

  function addUniqueAdverts(targetMap, adverts) {
    for (const advert of adverts) {
      const key = getAdvertKey(advert);
      if (!targetMap.has(key)) {
        targetMap.set(key, advert);
      }
    }
  }

  function toSafeText(value, fallback = "N/A") {
    if (value === null || value === undefined) {
      return fallback;
    }

    const text = String(value).trim();
    return text || fallback;
  }

  function toAbsoluteUrl(rawUrl, fallbackUrl = "https://www.mobile.bg") {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) {
      return fallbackUrl;
    }

    const value = rawUrl.trim();
    if (/^https?:\/\//i.test(value)) {
      return value;
    }

    if (value.startsWith("//")) {
      return `https:${value}`;
    }

    return `https://www.mobile.bg/${value.replace(/^\/+/, "")}`;
  }

  function splitPriceLines(priceText) {
    const safePrice = toSafeText(priceText, "N/A");
    if (safePrice === "N/A") {
      return {
        eur: "N/A",
        bgn: ""
      };
    }

    const eurMatch = safePrice.match(/[\d\s.,\u00A0]+\s*€/);
    const bgnMatch = safePrice.match(/[\d\s.,\u00A0]+\s*лв\.?/i);

    return {
      eur: eurMatch ? eurMatch[0].trim() : safePrice,
      bgn: bgnMatch ? bgnMatch[0].trim() : ""
    };
  }

  function injectStyles() {
    if (document.getElementById(CONFIG.styleId)) {
      return;
    }

    const style = document.createElement("style");
    style.id = CONFIG.styleId;
    style.textContent = `
      #${CONFIG.banner.id} {
        margin: 12px 0;
        padding: 10px 12px;
        border-radius: 8px;
        border: 1px solid #d0d7de;
        background: #f6f8fa;
        color: #111827;
        font-size: 14px;
        font-weight: 600;
      }
    `;

    document.head.appendChild(style);
  }

  function createOrGetBanner(listContainer) {
    let banner = document.getElementById(CONFIG.banner.id);
    if (banner) {
      return banner;
    }

    banner = document.createElement("div");
    banner.id = CONFIG.banner.id;
    banner.textContent = CONFIG.banner.loadingText;

    const parent = listContainer.parentElement || document.body;
    parent.insertBefore(banner, listContainer);

    return banner;
  }

  function setBannerText(banner, text) {
    if (banner) {
      banner.textContent = text;
    }
  }

  function createListingCard(advert) {
    const advertLink = toAbsoluteUrl(advert && advert.idalink ? advert.idalink : "");
    const imageUrl = toAbsoluteUrl(
      advert && advert.pict ? advert.pict : "",
      "https://www.mobile.bg/images/no_image.svg"
    );
    const priceLines = splitPriceLines(advert && advert.price);

    const card = document.createElement("div");
    // Keep class list neutral so desktop VIP styling cannot reorder results.
    card.className = "item";
    card.dataset.vip = advert && advert.vip ? String(advert.vip) : "0";
    if (advert && advert.ida) {
      card.id = `ida${String(advert.ida)}`;
    }

    const photo = document.createElement("div");
    photo.className = "photo";

    const wrapper = document.createElement("div");
    wrapper.className = "wrapper";

    const big = document.createElement("div");
    big.className = "big";

    const imageLink = document.createElement("a");
    imageLink.href = advertLink;
    imageLink.className = "image saveSlink";
    imageLink.target = "_blank";
    imageLink.rel = "noopener noreferrer";

    const image = document.createElement("img");
    image.src = imageUrl;
    image.className = "pic";
    image.loading = "lazy";
    image.alt = toSafeText(advert && advert.title, "Car listing image");

    imageLink.appendChild(image);
    big.appendChild(imageLink);
    wrapper.appendChild(big);
    photo.appendChild(wrapper);
    card.appendChild(photo);

    const text = document.createElement("div");
    text.className = "text";

    const zaglavie = document.createElement("div");
    zaglavie.className = "zaglavie";

    const titleLink = document.createElement("a");
    titleLink.href = advertLink;
    titleLink.className = "title saveSlink";
    titleLink.target = "_blank";
    titleLink.rel = "noopener noreferrer";
    titleLink.textContent = toSafeText(advert && advert.title, "Untitled advert");

    const price = document.createElement("div");
    price.className = "price";
    const priceValue = document.createElement("div");
    priceValue.textContent = priceLines.eur;
    if (priceLines.bgn) {
      priceValue.appendChild(document.createElement("br"));
      priceValue.append(priceLines.bgn);
    }
    price.appendChild(priceValue);

    zaglavie.appendChild(titleLink);
    zaglavie.appendChild(price);
    text.appendChild(zaglavie);

    const params = document.createElement("div");
    params.className = "params";
    const yearSpan = document.createElement("span");
    yearSpan.textContent = `Година: ${toSafeText(advert && advert.year)}`;
    const engineSpan = document.createElement("span");
    engineSpan.textContent = `Двигател: ${toSafeText(advert && advert.engine_type)}`;
    params.appendChild(yearSpan);
    params.appendChild(engineSpan);
    text.appendChild(params);

    const seller = document.createElement("div");
    seller.className = "seller FREE";
    const sInfo = document.createElement("div");
    sInfo.className = "sInfo";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = "Регион:";
    const location = document.createElement("div");
    location.className = "location";
    location.textContent = toSafeText(advert && advert.locat);
    sInfo.appendChild(name);
    sInfo.appendChild(location);
    seller.appendChild(sInfo);
    text.appendChild(seller);

    card.appendChild(text);

    const links = document.createElement("div");
    links.className = "links";
    const linksInner = document.createElement("div");
    const detailsLink = document.createElement("a");
    detailsLink.href = advertLink;
    detailsLink.className = "photos saveSlink";
    detailsLink.target = "_blank";
    detailsLink.rel = "noopener noreferrer";
    detailsLink.textContent = "Повече детайли";
    linksInner.appendChild(detailsLink);
    links.appendChild(linksInner);
    card.appendChild(links);

    return card;
  }

  function renderSortedListings(listContainer, adverts) {
    const fragment = document.createDocumentFragment();
    for (const advert of adverts) {
      fragment.appendChild(createListingCard(advert));
    }

    listContainer.innerHTML = "";
    listContainer.appendChild(fragment);
  }

  async function fetchAdvertsPage(page, baseRequestUri) {
    const url = buildApiUrl(page, baseRequestUri);
    log(`Fetching page ${page}`, url);

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json"
        }
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const payload = await response.json();
      const adverts = Array.isArray(payload && payload.data && payload.data.adverts)
        ? payload.data.adverts
        : [];

      const advertsCountRaw = payload && payload.data ? payload.data.adverts_count : 0;
      const advertsCount = parseAdvertsCount(advertsCountRaw);

      return {
        adverts,
        advertsCount: Number.isFinite(advertsCount) ? advertsCount : 0,
        ok: payload && payload.status === "success"
      };
    } catch (err) {
      error(`Failed to fetch page ${page}`, err);
      return {
        adverts: [],
        advertsCount: 0,
        ok: false
      };
    }
  }

  async function fetchAllAdverts(requestUri) {
    const uniqueMap = new Map();

    const firstPage = await fetchAdvertsPage(1, requestUri);
    addUniqueAdverts(uniqueMap, firstPage.adverts);

    const totalCount = Math.max(firstPage.advertsCount || 0, uniqueMap.size);
    let totalPages = Math.max(1, Math.ceil(totalCount / CONFIG.advertsPerPage));

    // Some result sets report only the current page count. If page 1 is full,
    // switch to discovery mode and continue fetching until pages end.
    if (totalPages <= 1 && firstPage.adverts.length >= CONFIG.advertsPerPage) {
      totalPages = CONFIG.maxAutoDiscoveryPages;
      log("Switching to auto-discovery mode due unreliable adverts_count.");
    }

    log(`Total adverts reported: ${totalCount}`);
    log(`Total pages to fetch: ${totalPages}`);

    if (totalPages <= 1) {
      return Array.from(uniqueMap.values());
    }

    let noProgressBatches = 0;
    for (let startPage = 2; startPage <= totalPages; startPage += CONFIG.concurrency) {
      const batchPages = [];
      for (
        let page = startPage;
        page < startPage + CONFIG.concurrency && page <= totalPages;
        page += 1
      ) {
        batchPages.push(page);
      }

      log(`Fetching batch: ${batchPages.join(", ")}`);
      const batchResults = await Promise.all(
        batchPages.map((page) => fetchAdvertsPage(page, requestUri))
      );

      const sizeBeforeBatch = uniqueMap.size;
      let nonEmptyResponsesInBatch = 0;
      let hasFullPageInBatch = false;

      for (const result of batchResults) {
        if (result.adverts.length > 0) {
          nonEmptyResponsesInBatch += 1;
        }
        if (result.adverts.length >= CONFIG.advertsPerPage) {
          hasFullPageInBatch = true;
        }
        addUniqueAdverts(uniqueMap, result.adverts);
      }

      const addedInBatch = uniqueMap.size - sizeBeforeBatch;
      if (addedInBatch <= 0) {
        noProgressBatches += 1;
      } else {
        noProgressBatches = 0;
      }

      // When the reported page count was unreliable, this ends discovery
      // as soon as we hit empty pages or repeated duplicates.
      const isAutoDiscoveryRun = totalPages === CONFIG.maxAutoDiscoveryPages;
      if (isAutoDiscoveryRun) {
        if (nonEmptyResponsesInBatch === 0) {
          log("Stopping auto-discovery: batch returned no adverts.");
          break;
        }

        if (!hasFullPageInBatch) {
          log("Stopping auto-discovery: reached final non-full batch.");
          break;
        }

        if (noProgressBatches >= CONFIG.maxNoProgressBatches) {
          log("Stopping auto-discovery: no new listings found in consecutive batches.");
          break;
        }
      }

      if (startPage + CONFIG.concurrency <= totalPages) {
        await sleep(CONFIG.batchDelayMs);
      }
    }

    return Array.from(uniqueMap.values());
  }

  function sortAdvertsByPrice(adverts) {
    return [...adverts].sort((a, b) => {
      const priceA = parseEurPrice(a && a.price);
      const priceB = parseEurPrice(b && b.price);

      if (!Number.isFinite(priceA) && Number.isFinite(priceB)) {
        return 1;
      }

      if (Number.isFinite(priceA) && !Number.isFinite(priceB)) {
        return -1;
      }

      if (priceA === priceB) {
        return String((a && a.ida) || "").localeCompare(String((b && b.ida) || ""));
      }

      return priceA - priceB;
    });
  }

  async function runGlobalPriceSort() {
    if (isRunning) {
      warn("Sort is already running.");
      return;
    }

    if (!isSearchResultsPage()) {
      log("Not a search results page. Skipping.", {
        href: window.location.href,
        requestUri: getRequestUriFromLocation()
      });
      return;
    }

    const listContainer = await waitForElement(CONFIG.selectors.listContainer, 10000);
    if (!listContainer) {
      warn("Listing container not found.");
      return;
    }

    isRunning = true;
    injectStyles();
    const banner = createOrGetBanner(listContainer);
    setBannerText(banner, CONFIG.banner.loadingText);

    try {
      const requestUriRaw = getRequestUriFromLocation();
      const requestUri = stripPaginationFromRequestUri(requestUriRaw);
      if (!requestUri) {
        throw new Error("Could not extract request_uri from the current URL.");
      }

      log("Extracted request_uri:", requestUriRaw);
      if (requestUri !== requestUriRaw) {
        log("Normalized request_uri without pagination segment:", requestUri);
      }

      const allAdverts = await fetchAllAdverts(requestUri);
      const sortedAdverts = sortAdvertsByPrice(allAdverts);

      renderSortedListings(listContainer, sortedAdverts);
      setBannerText(banner, CONFIG.banner.loadedText(sortedAdverts.length));

      log(`Rendered ${sortedAdverts.length} sorted listings.`);
    } catch (err) {
      error("Global sorting failed.", err);
      setBannerText(banner, "Failed to sort listings. Check console for details.");
    } finally {
      isRunning = false;
    }
  }

  function bootstrap() {
    let lastKnownUrl = window.location.href;

    const handlePotentialNavigation = () => {
      if (window.location.href === lastKnownUrl) {
        return;
      }

      lastKnownUrl = window.location.href;
      log("URL changed:", lastKnownUrl);
      runGlobalPriceSort();
    };

    const originalPushState = history.pushState;
    history.pushState = function pushStateWrapper(...args) {
      const result = originalPushState.apply(this, args);
      setTimeout(handlePotentialNavigation, 0);
      return result;
    };

    const originalReplaceState = history.replaceState;
    history.replaceState = function replaceStateWrapper(...args) {
      const result = originalReplaceState.apply(this, args);
      setTimeout(handlePotentialNavigation, 0);
      return result;
    };

    window.addEventListener("popstate", handlePotentialNavigation);
    window.addEventListener("hashchange", handlePotentialNavigation);

    if (document.readyState === "complete") {
      runGlobalPriceSort();
      return;
    }

    window.addEventListener(
      "load",
      () => {
        runGlobalPriceSort();
      },
      { once: true }
    );
  }

  bootstrap();
})();
