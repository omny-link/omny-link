package link.omny.catalog.repositories;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;
import link.omny.catalog.CatalogTestApplication;
import link.omny.catalog.model.Order;
import link.omny.catalog.model.OrderItem;

@SpringBootTest(classes = CatalogTestApplication.class, properties = {
    "springdoc.api-docs.enabled=false", "springdoc.swagger-ui.enabled=false" })
@Transactional
class OrderRepositoryTest {
    @Autowired
    private OrderRepository orders;

    @Autowired
    private EntityManager entityManager;

    @Test
    void findsActiveOrdersForContactsRegardlessOfItemStatus() {
        Order noItems = order("no items", "tenant-a", 43078L, null);
        Order activeItems = order("active items", "tenant-a", 43078L, null);
        activeItems.addOrderItem(item("active"));
        activeItems.addOrderItem(item("deleted"));
        Order deletedItems = order("deleted items", "tenant-a", 43078L, null);
        deletedItems.addOrderItem(item("deleted"));
        Order otherContact = order("other contact", "tenant-a", 43079L, null);
        Order otherTenant = order("other tenant", "tenant-b", 43078L, null);
        Order deletedOrder = order("deleted order", "tenant-a", 43078L, "deleted");
        orders.saveAll(List.of(noItems, activeItems, deletedItems, otherContact, otherTenant, deletedOrder));
        entityManager.flush();
        entityManager.clear();

        assertThat(orders.findAllForContacts("tenant-a", new Long[] { 43078L }))
                .extracting(Order::getName)
                .containsExactlyInAnyOrder("no items", "active items", "deleted items");
    }

    private Order order(String name, String tenantId, Long contactId, String stage) {
        Order order = new Order(name);
        order.setTenantId(tenantId);
        order.setContactId(contactId);
        order.setStage(stage);
        return order;
    }

    private OrderItem item(String status) {
        OrderItem item = new OrderItem("item");
        item.setStatus(status);
        return item;
    }
}