/*
 * Copyright 2026 Tim Stephenson and contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 */
package link.omny.supportservices.model;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Field;
import java.util.List;

import jakarta.persistence.Transient;

import org.junit.jupiter.api.Test;
import org.springframework.hateoas.Link;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class NumberSequenceTest {

    @Test
    void linksRemainTransientAndSerializable() throws NoSuchFieldException {
        Field links = NumberSequence.class.getDeclaredField("links");
        boolean jpaTransient = links.isAnnotationPresent(Transient.class);
        assertTrue(jpaTransient);
        assertTrue(links.isAnnotationPresent(
                org.springframework.data.annotation.Transient.class));

        NumberSequence sequence = new NumberSequence("Contact", "acme");
        sequence.setLinks(List.of(Link.of("/sequences/Contact")));
        JsonNode json = new ObjectMapper().valueToTree(sequence);

        String href = json.get("links").get(0).get("href").asString();
        assertEquals("/sequences/Contact", href);
    }
}