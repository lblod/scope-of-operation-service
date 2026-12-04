import { sparqlEscapeString, sparqlEscapeUri, uuid, query } from "mu";
import { updateSudo } from "@lblod/mu-auth-sudo";
import { creatorUri, locationGraph, PREFIX } from "../config";

/**
 * @typedef {object} LocationDetails
 * @property {string} uri - The URI of the location resource.
 * @property {string} uuid - The UUID of the location resource.
 * @property {string} label - The label of the location resource.
 * @property {string} level - The level of the location resource.
 */

/**
 * Construct a filter that leaves out inactive locations. A location is inactive
 * when it has an `ext:inactive` value, e.g. a municipality that ceased to exist
 * through a merger. This is the same rule the frontend uses to leave such
 * locations out of its pickers.
 * @param {string} variable - The SPARQL variable that is bound to the location.
 * @returns {string} A filter for the location's graph pattern.
 */
function activeLocationFilter(variable) {
  return `FILTER NOT EXISTS { ${variable} ext:inactive ?inactive . }`;
}

/**
 * Retrieve the locations that are within the provided location.
 * @param {string} location - The URI of the containing location.
 * @param {boolean} [onlyActive] - Whether to leave out inactive locations.
 * @returns {Promise<LocationDetails[] | undefined>} The details of all
 *     locations that are within the provided one.
 */
export async function getContainedLocations(location, onlyActive = false) {
  const select = `
    ${PREFIX.prov}
    ${PREFIX.mu}
    ${PREFIX.geo}
    ${PREFIX.rdfs}
    ${PREFIX.ext}

    SELECT DISTINCT ?uri ?uuid ?label ?level
    WHERE {
    GRAPH ${sparqlEscapeUri(locationGraph)} {
        ?uri a prov:Location ;
             geo:sfWithin ${sparqlEscapeUri(location)} ;
             mu:uuid ?uuid ;
             rdfs:label ?label ;
             ext:werkingsgebiedNiveau ?level .
        ${onlyActive ? activeLocationFilter("?uri") : ""}
      }
    }
  `;

  const result = await query(select);

  if (result.results.bindings.length) {
    return result.results.bindings.flatMap((binding) =>
      bindingToLocationObject(binding),
    );
  } else {
    console.log(`No locations found within ${location}`);
  }
}

/**
 * Retrieve the details for the provided location resources.
 * @param {string[]} locations - The URIs of the required resources.
 * @returns {Promise<LocationDetails[] | undefined>} The details for each found
 *    location resource. Undefined if no URIs were provided or none of the
 *    provided URIs identify a location resource.
 */
export async function getLocationDetails(...locations) {
  const uriValues = locations.flatMap((uri) => sparqlEscapeUri(uri)).join("\n");

  const select = `
      ${PREFIX.prov}
      ${PREFIX.mu}
      ${PREFIX.ext}
      ${PREFIX.rdfs}

      SELECT DISTINCT ?uri ?uuid ?label ?level
      WHERE {
        GRAPH ${sparqlEscapeUri(locationGraph)} {
          ?uri a prov:Location ;
               mu:uuid ?uuid ;
               rdfs:label ?label ;
               ext:werkingsgebiedNiveau ?level .

          VALUES ?uri {
            ${uriValues}
          }
        }
      }
    `;

  const result = await query(select);

  if (result.results.bindings.length) {
    return result.results.bindings.flatMap((binding) =>
      bindingToLocationObject(binding),
    );
  } else {
    console.log("No location resources found with the provided UUIDs");
  }
}

/**
 * Convert a binding resulting from a select query to a location details object.
 * This requires that the provided binding has the necessary properties,
 * otherwise an error will be thrown.
 * @param {object} binding - An object that should contain the correct
 *     properties.
 * @returns {LocationDetails} A location details object containing the
 *     corresponding values of the provided binding.
 */
function bindingToLocationObject(binding) {
  return {
    uri: binding.uri.value,
    uuid: binding.uuid.value,
    label: binding.label.value,
    level: binding.level.value,
  };
}

/**
 * Find the URIs for the locations resources with the given UUIDs. Any UUID for
 * which no corresponding location resource is found are ignored.
 * @param {string[]} locations - The UUIDs to transform to URIs.
 * @returns {Promise<string[] | undefined>} An array containing the URIs that
 *     correspond to the provided UUIDs.
 */
export async function getLocationUrisForUuids(...locations) {
  const uuidValues = locations
    .flatMap((uuid) => sparqlEscapeString(uuid))
    .join("\n");

  const select = `
      ${PREFIX.prov}
      ${PREFIX.mu}

      SELECT DISTINCT ?location
      WHERE {
        GRAPH ${sparqlEscapeUri(locationGraph)} {
          ?location a prov:Location ;
                    mu:uuid ?uuid .
          VALUES ?uuid {
            ${uuidValues}
          }
        }
      }
    `;

  const result = await query(select);

  if (result.results.bindings.length) {
    return result.results.bindings.flatMap((binding) => binding.location.value);
  } else {
    console.log("No location resources found for the provided UUIDs.");
  }
}

/**
 * Retrieve all locations that contain a specified  amount of locations.
 * @param {number} amountOfContained - The amount of locations that should be
 *     contained.
 * @returns {Promise<LocationDetails[] | undefined>} The locations that contain
 *     the right amount of locations.
 */
export async function getMatchingLocationCandidates(amountOfContained) {
  const select = `
    ${PREFIX.prov}
    ${PREFIX.mu}
    ${PREFIX.rdfs}
    ${PREFIX.ext}
    ${PREFIX.geo}

    SELECT DISTINCT ?uri
    WHERE {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ?uri a prov:Location .
      }
      {
        SELECT ?uri (COUNT(DISTINCT ?contained) AS ?noOfContained)
        WHERE {
          GRAPH ${sparqlEscapeUri(locationGraph)} {
            ?contained geo:sfWithin ?uri .
          }
        }
        GROUP BY ?uri
      }
      FILTER (?noOfContained = ${amountOfContained})
    }`;

  const result = await query(select);

  if (result.results.bindings.length) {
    return result.results.bindings.flatMap((binding) => binding.uri.value);
  } else {
    console.log(
      "No location found with the right amount of contained locations.",
    );
  }
}

/**
 * Retrieve all provinces that contain a specified amount of active locations.
 * @param {number} amountOfContained - The amount of active locations that
 *     should be contained.
 * @returns {Promise<string[]>} The URIs of the provinces that contain the
 *     right amount of active locations.
 */
export async function getMatchingProvinceCandidates(amountOfContained) {
  const select = `
    ${PREFIX.prov}
    ${PREFIX.ext}
    ${PREFIX.geo}

    SELECT DISTINCT ?uri
    WHERE {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ?uri a prov:Location ;
             ext:werkingsgebiedNiveau ?level .
        FILTER (STR(?level) = "Provincie")
      }
      {
        SELECT ?uri (COUNT(DISTINCT ?contained) AS ?noOfContained)
        WHERE {
          GRAPH ${sparqlEscapeUri(locationGraph)} {
            ?contained a prov:Location ;
                       geo:sfWithin ?uri .
            ${activeLocationFilter("?contained")}
          }
        }
        GROUP BY ?uri
      }
      FILTER (?noOfContained = ${amountOfContained})
    }`;

  const result = await query(select);

  return result.results.bindings.map((binding) => binding.uri.value);
}

/**
 * Retrieve the locations that are contained in the provided locations.
 * @param {...string} location - The URI of the location for which the contained
 *     ones should be listed.
 * @param {boolean} [onlyActive] - Whether to leave out inactive locations.
 * @returns {Promise<string[] | undefined>} The URIs of the contained locations.
 */
export async function listContainedLocations(location, onlyActive = false) {
  const select = `
    ${PREFIX.prov}
    ${PREFIX.geo}
    ${PREFIX.ext}

    SELECT DISTINCT ?contained
    WHERE {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ?contained a prov:Location ;
                   geo:sfWithin ${sparqlEscapeUri(location)}.
        ${onlyActive ? activeLocationFilter("?contained") : ""}
      }
    }`;

  const result = await query(select);
  if (result.results.bindings.length) {
    return result.results.bindings.flatMap(
      (binding) => binding.contained.value,
    );
  } else {
    console.log("No contained locations found for ${location}");
  }
}

/**
 * Insert a new location resource with the given label and level into the
 * specified graph.
 * @param {string} label - The value that should be inserted as label for the
 *   new location.
 * @param {string} level - The label for the level of the new location.
 * @returns {Promise<LocationDetails>} The details of the new location resource.
 */
export async function insertLocationResource(label, level) {
  const locationUuid = uuid();
  const locationUri = `http://data.lblod.info/id/werkingsgebieden/${locationUuid}`;

  const insert = `
    ${PREFIX.prov}
    ${PREFIX.mu}
    ${PREFIX.ext}
    ${PREFIX.rdfs}
    ${PREFIX.dcterms}

    INSERT DATA {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ${sparqlEscapeUri(locationUri)} a prov:Location ;
          mu:uuid ${sparqlEscapeString(locationUuid)} ;
          rdfs:label ${sparqlEscapeString(label)} ;
          ext:werkingsgebiedNiveau ${sparqlEscapeString(level)} ;
          dcterms:creator ${sparqlEscapeUri(creatorUri)} .
      }
    }
  `;

  await updateSudo(insert);

  return { uri: locationUri, uuid: locationUuid, label: label, level: level };
}

/**
 * Link a given location to the locations it contains.
 * @param {string} location - The URI of the containing location.
 * @param {...string} containedLocations - The URIs of the contained locations.
 */
export async function linkContainedLocations(location, ...containedLocations) {
  const sfWithinTriples = containedLocations
    .flatMap((loc) => createSfWithinTriple(loc, location))
    .join("\n");

  const insert = `
    ${PREFIX.geo}

    INSERT DATA {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ${sfWithinTriples}
      }
    }
  `;

  await updateSudo(insert);
}

function createSfWithinTriple(subject, object) {
  return `${sparqlEscapeUri(subject)} geo:sfWithin ${sparqlEscapeUri(object)} .`;
}

/**
 * Retrieve the reference regions (nl. referentieregio's) covered by a scope of
 * operation. The reference regions are derived from the scope by walking down to
 * its constituent municipalities and then up to each municipality's containing
 * reference region, returning the distinct set. This handles every shape of
 * scope: a single municipality, a district, a province, or a composed scope
 * (nl. "samengesteld werkingsgebied"). An organization can thus cover multiple
 * reference regions.
 * @param {string} scope - The URI of the scope (werkingsgebied) location.
 * @returns {Promise<{uri: string, uuid: string, label: string}[]>} The distinct
 *     reference regions covered by the provided scope.
 */
export async function getReferentieregiosForScope(scope) {
  const select = `
    ${PREFIX.prov}
    ${PREFIX.mu}
    ${PREFIX.geo}
    ${PREFIX.rdfs}
    ${PREFIX.ext}

    SELECT DISTINCT ?uri ?uuid ?label
    WHERE {
      GRAPH ${sparqlEscapeUri(locationGraph)} {
        ?uri mu:uuid ?uuid ;
             rdfs:label ?label ;
             ext:werkingsgebiedNiveau ?level .
        # NOTE: only the "Referentieregio" level value carries an @nl language
        # tag in the data (the other levels are plain literals), so compare on
        # the string value to stay tag-agnostic.
        FILTER (STR(?level) = "Referentieregio")
        {
          # the scope is itself a municipality, contained in the region
          ${sparqlEscapeUri(scope)} geo:sfWithin ?uri .
        } UNION {
          # the scope contains municipalities (a composed scope or a province)
          ?municipality geo:sfWithin ${sparqlEscapeUri(scope)} ;
                        ext:werkingsgebiedNiveau "Gemeente" ;
                        geo:sfWithin ?uri .
        } UNION {
          # the scope is a district, contained in a municipality
          ${sparqlEscapeUri(scope)} geo:sfWithin ?municipality .
          ?municipality ext:werkingsgebiedNiveau "Gemeente" ;
                        geo:sfWithin ?uri .
        }
      }
    }
  `;

  const result = await query(select);

  return result.results.bindings.map((binding) => ({
    uri: binding.uri.value,
    uuid: binding.uuid.value,
    label: binding.label.value,
  }));
}
