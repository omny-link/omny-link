package link.omny.catalog;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.MapperFeature;

class CatalogConfigTest {

    @Test
    void mapperHonorsViewInclusionProperty() {
        CatalogConfig config = new CatalogConfig();
        MockEnvironment env = new MockEnvironment();
        ReflectionTestUtils.setField(config, "env", env);

        var mapper = config.objectMapper();
        assertFalse(mapper.isEnabled(MapperFeature.DEFAULT_VIEW_INCLUSION));
        env.setProperty("spring.jackson.mapper.default-view-inclusion", "true");
        mapper = config.objectMapper();
        assertTrue(mapper.isEnabled(MapperFeature.DEFAULT_VIEW_INCLUSION));
    }
}