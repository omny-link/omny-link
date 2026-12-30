package link.omny.custmgmt.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.springframework.hateoas.EntityModel;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import link.omny.custmgmt.model.Account;
import link.omny.custmgmt.model.Contact;
import link.omny.custmgmt.model.views.AccountViews;

class AccountJsonTest {

    @Test
    void accountRequestCanBeDeserialized() {
        Account account = new ObjectMapper().readValue(
                "{\"name\":\"Playwright Account\",\"email\":\"account@example.invalid\"}",
                Account.class);
        assertEquals("Playwright Account", account.getName());
    }

    @Test
    void contactRequestCanBeDeserialized() {
        String input = "{\"firstName\":\"Playwright\",\"accountId\":1}";
        Contact contact = new ObjectMapper().readValue(input, Contact.class);
        assertEquals("Playwright", contact.getFirstName());
    }

    @Test
    void accountSummaryIncludesItsName() {
        Account account = new Account();
        account.setName("Playwright Account");
        account.setCompanyNumber("12345678");
        var builder = JsonMapper.builder();
        builder.enable(MapperFeature.DEFAULT_VIEW_INCLUSION);
        var writer = builder.build().writerWithView(AccountViews.Summary.class);
        String json = writer.writeValueAsString(EntityModel.of(account));
        assertTrue(json.contains("Playwright Account"), json);
        assertFalse(json.contains("12345678"), json);
    }
}